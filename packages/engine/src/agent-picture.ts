import { createHash } from "node:crypto";
import type { BlobStore, PubSub } from "@agenteschat/adapters";
import { and, type Database, eq, isNull, schema } from "@agenteschat/db";
import { imageModelInfo, isImageBlocked } from "@agenteschat/providers";
import { AGENT_PICTURE_SIDES, agentPictureOf } from "@agenteschat/tokens/look";
import { ownsOrManagesAgent, REACH_COLUMNS } from "./audience";
import { recordAudit } from "./audit";
import { sniffImage, stripImageMetadata } from "./avatars";
import { caches } from "./cache";
import { ForbiddenError, NotFoundError, ValidationError } from "./errors";
import { publishAgentsChanged } from "./events";
import type { ModelGateway } from "./gateway";
import { imageSize } from "./image-size";
import { hasSvgRasterizer, rasterOwnSvg } from "./live/svg";
import { decodePng } from "./office/pdf-images";
import { getMembership, requirePermission } from "./organizations";

const { agents } = schema;

/**
 * An agent's picture (ADR 0314): what is sent (an upload, or a generated picture the person chose), checked by its
 * bytes. JPEG or PNG up to 2 MB and 4096 pixels a side; the apps send a square of 512 they drew themselves.
 */
export const AGENT_PICTURE_LIMITS = { maxBytes: 2 * 1024 * 1024, maxSide: 4096, descriptionChars: 600 };

/** The look a picture is kept beside when the agent had none of its own: the default one. */
const DEFAULT_LOOK = { color: "sky", eyes: "round", accessory: "none" } as const;

type PictureType = "image/jpeg" | "image/png";
const EXT: Record<PictureType, "jpg" | "png"> = { "image/jpeg": "jpg", "image/png": "png" };

/** The folder of an agent's pictures in the platform bucket. */
const folderOf = (orgId: string, agentId: string) => `agent-pictures/${orgId}/${agentId}/`;

/** The sent picture's bytes and type, or why it is refused (`agent_picture.*`). */
export function readAgentPicture(input: { imageBase64: string; contentType: string }) {
  const clean = input.imageBase64.replace(/^data:[^;]+;base64,/, "").replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean))
    throw new ValidationError("The image isn't base64", "agent_picture.not_base64");
  const bytes = new Uint8Array(Buffer.from(clean, "base64"));
  if (bytes.length === 0) throw new ValidationError("The image is empty", "agent_picture.empty");
  if (bytes.length > AGENT_PICTURE_LIMITS.maxBytes)
    throw new ValidationError("The image can be up to 2 MB", "agent_picture.too_large", { maxMb: 2 });
  const type = sniffImage(bytes);
  if ((type !== "image/jpeg" && type !== "image/png") || type !== input.contentType)
    throw new ValidationError("Use a JPEG or PNG image", "agent_picture.type");
  const size = imageSize(bytes);
  if (!size) throw new ValidationError("The image can't be read", "agent_picture.unreadable");
  if (size.width > AGENT_PICTURE_LIMITS.maxSide || size.height > AGENT_PICTURE_LIMITS.maxSide)
    throw new ValidationError("The image can be up to 4096 pixels a side", "agent_picture.too_big", {
      maxPx: AGENT_PICTURE_LIMITS.maxSide,
    });
  return { bytes, type: type as PictureType };
}

/** Whether a PNG the server drew shows anything: an image resvg could not read comes out see-through. */
function showsSomething(png: Uint8Array) {
  const decoded = decodePng(png, AGENT_PICTURE_SIDES.large ** 2);
  return Boolean(decoded?.alpha.some((a) => a > 0));
}

/**
 * The picture drawn again at the avatar sizes (`AGENT_PICTURE_SIDES`), cropped to the middle square, as new PNGs: what
 * was sent (its metadata, its other chunks) is never stored. A server that can't draw (resvg didn't load) keeps the
 * sent image without its metadata as both sizes, the apps having sent a square of 512 already.
 */
export async function drawAgentPicture(bytes: Uint8Array, type: PictureType) {
  if (!hasSvgRasterizer()) {
    const body = stripImageMetadata(bytes, type);
    return { large: body, small: body, ext: EXT[type], contentType: type as string };
  }
  const data = `data:${type};base64,${Buffer.from(bytes).toString("base64")}`;
  const at = async (side: number) => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}" viewBox="0 0 ${side} ${side}"><image width="${side}" height="${side}" preserveAspectRatio="xMidYMid slice" href="${data}"/></svg>`;
    const png = await rasterOwnSvg(svg, { width: side });
    if (!png || !showsSomething(png)) throw new ValidationError("The image can't be read", "agent_picture.unreadable");
    return png;
  };
  return {
    large: await at(AGENT_PICTURE_SIDES.large),
    small: await at(AGENT_PICTURE_SIDES.small),
    ext: "png" as const,
    contentType: "image/png",
  };
}

/** The agent as its look's editors may change it: its owner or who manages it (ADR 0085 addendum of 2026-11-17). */
async function editableAgent(db: Database, actorId: string, orgId: string, agentId: string) {
  const membership = await requirePermission(db, actorId, orgId, "read");
  const [agent] = await db
    .select({ name: agents.name, archivedAt: agents.archivedAt, appearance: agents.appearance, ...REACH_COLUMNS })
    .from(agents)
    .where(and(eq(agents.id, agentId), eq(agents.orgId, orgId), isNull(agents.deletedAt)));
  if (!agent || agent.archivedAt) throw new NotFoundError("Agent not found");
  if (!ownsOrManagesAgent(agent, actorId, membership))
    throw new ForbiddenError("Only the agent's owner or an admin can change its picture");
  return agent;
}

/** Removes every file of the agent's pictures but `keep`'s (its large and small files). */
export async function sweepAgentPictures(blobs: BlobStore, orgId: string, agentId: string, keep?: string) {
  const name = keep?.split("/").pop();
  const kept = name ? [name, name.replace(/\.(png|jpg)$/, ".sm.$1")] : [];
  const folder = folderOf(orgId, agentId);
  const keys = await blobs.list(folder).catch(() => [] as string[]);
  for (const key of keys) {
    if (kept.includes(key.slice(folder.length))) continue;
    await blobs.delete(key).catch(() => undefined);
  }
}

/** Saves a look and announces it: the agent's caches forgotten, its workspace's apps read the agents again. */
async function saveLook(
  deps: { db: Database; pubsub?: PubSub },
  orgId: string,
  agentId: string,
  appearance: Record<string, string> | null,
) {
  const [updated] = await deps.db
    .update(agents)
    .set({ appearance: appearance as typeof agents.$inferInsert.appearance, updatedAt: new Date() })
    .where(and(eq(agents.id, agentId), eq(agents.orgId, orgId)))
    .returning();
  if (!updated) throw new NotFoundError("Agent not found");
  caches.agents.delete(`${orgId}:${agentId}`);
  caches.agents.delete(`${orgId}:team`);
  await publishAgentsChanged(deps.pubsub, orgId);
  return updated;
}

/**
 * Sets an agent's picture (`PUT …/agents/{agentId}/picture`, ADR 0314): an upload or a generated picture the person
 * chose, checked by `readAgentPicture`, drawn again by `drawAgentPicture` and stored in the platform bucket, served to
 * the workspace's members by `GET /api/app/agent-pictures/{orgId}/{agentId}/{file}`. Its address goes into the agent's
 * look (`appearance.picture`), which every app already reads, beside the symbol's color, eyes and accessory, which stay
 * as they were and show where the picture can't. Its owner or who manages it. Audited.
 */
export async function setAgentPicture(
  deps: { db: Database; blobs: BlobStore; pubsub?: PubSub },
  actorId: string,
  orgId: string,
  agentId: string,
  input: { imageBase64: string; contentType: string },
) {
  const agent = await editableAgent(deps.db, actorId, orgId, agentId);
  const { bytes, type } = readAgentPicture(input);
  const drawn = await drawAgentPicture(bytes, type);
  const hash = createHash("sha256").update(drawn.large).digest("hex").slice(0, 16);
  const folder = folderOf(orgId, agentId);
  await deps.blobs.put(`${folder}${hash}.${drawn.ext}`, drawn.large, { contentType: drawn.contentType });
  await deps.blobs.put(`${folder}${hash}.sm.${drawn.ext}`, drawn.small, { contentType: drawn.contentType });
  const picture = `/api/app/agent-pictures/${orgId}/${agentId}/${hash}.${drawn.ext}`;
  const { picture: _was, ...look } = (agent.appearance ?? DEFAULT_LOOK) as Record<string, string>;
  const updated = await saveLook(deps, orgId, agentId, { ...look, picture });
  await sweepAgentPictures(deps.blobs, orgId, agentId, picture);
  await recordAudit(deps.db, {
    orgId,
    actor: { type: "person", id: actorId },
    action: "agent.picture_changed",
    target: { type: "agent", id: agentId },
  });
  return updated;
}

/**
 * Takes the picture away (`DELETE …/agents/{agentId}/picture`): the agent shows its symbol again, in the look it had.
 * Its owner or who manages it. Audited when there was one.
 */
export async function removeAgentPicture(
  deps: { db: Database; blobs: BlobStore; pubsub?: PubSub },
  actorId: string,
  orgId: string,
  agentId: string,
) {
  const agent = await editableAgent(deps.db, actorId, orgId, agentId);
  const had = agentPictureOf(agent.appearance);
  const { picture: _was, ...look } = (agent.appearance ?? {}) as Record<string, string>;
  const updated = await saveLook(deps, orgId, agentId, agent.appearance ? look : null);
  await sweepAgentPictures(deps.blobs, orgId, agentId);
  if (had)
    await recordAudit(deps.db, {
      orgId,
      actor: { type: "person", id: actorId },
      action: "agent.picture_removed",
      target: { type: "agent", id: agentId },
    });
  return updated;
}

/**
 * A stored picture for `GET /api/app/agent-pictures/{orgId}/{agentId}/{file}`: for the workspace's members, while it
 * is the agent's picture now (an old address answers 404, so the apps draw the symbol).
 */
export async function agentPictureFile(
  deps: { db: Database; blobs: BlobStore },
  viewerId: string,
  orgId: string,
  agentId: string,
  file: string,
) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  if (!uuid.test(orgId) || !uuid.test(agentId) || !/^[0-9a-f]{16}(\.sm)?\.(png|jpg)$/.test(file))
    throw new NotFoundError("Not found");
  if (!(await getMembership(deps.db, viewerId, orgId))) throw new NotFoundError("Not found");
  const [agent] = await deps.db
    .select({ appearance: agents.appearance })
    .from(agents)
    .where(and(eq(agents.id, agentId), eq(agents.orgId, orgId), isNull(agents.deletedAt)));
  const current = agentPictureOf(agent?.appearance)?.split("/").pop();
  if (!current || file.replace(".sm.", ".") !== current) throw new NotFoundError("Not found");
  const object = await deps.blobs.get(`${folderOf(orgId, agentId)}${file}`);
  if (!object) throw new NotFoundError("Not found");
  return object;
}

/** What a person writes is the subject; the rest keeps every agent's picture an avatar, whoever describes it. */
export function agentPicturePrompt(description: string) {
  return [
    `A square avatar picture of: ${description}`,
    "One subject, centred, filling most of the frame, on a simple background that sets it off.",
    "It must read at a small size. No text, letters, logos, borders or watermarks.",
  ].join("\n");
}

/**
 * The image models an agent's picture is made with, in the order one is picked (ADR 0314): for each provider that
 * makes pictures, its established model with a low, fixed price for one square picture of about a thousand pixels
 * (Gemini's Nano Banana 2.1 at $0.034, OpenAI's GPT Image 2.5 Flare at $0.24 at worst, Gemini 2.5 Flash Image through
 * OpenRouter at $0.06 at worst). A workspace with none of them makes it with its first image model (its own endpoint's).
 */
export const AGENT_PICTURE_MODELS = [
  "gemini-nano-banana-2.1",
  "gpt-image-2.5-flare",
  "openrouter:google/gemini-2.5-flash-image",
] as const;

/** The image model a workspace makes agents' pictures with now (`AGENT_PICTURE_MODELS`), or null without one. */
export async function agentPictureModel(
  gateway: Pick<ModelGateway, "availableImageModels">,
  orgId: string,
): Promise<{ id: string; label: string } | null> {
  const available = await gateway.availableImageModels(orgId);
  const id = AGENT_PICTURE_MODELS.find((m) => available.includes(m)) ?? available[0];
  if (!id) return null;
  return { id, label: imageModelInfo(id)?.label ?? id };
}

/**
 * The image model an agent's picture would be made with (`GET …/agents/{agentId}/picture/model`), named in its
 * Generate tab; null says the workspace has no key for an image AI. Its owner or who manages it.
 */
export async function agentPictureModelFor(
  deps: { db: Database; gateway: Pick<ModelGateway, "availableImageModels"> | null },
  actorId: string,
  orgId: string,
  agentId: string,
) {
  await editableAgent(deps.db, actorId, orgId, agentId);
  return deps.gateway ? agentPictureModel(deps.gateway, orgId) : null;
}

/**
 * Makes a picture for an agent from a person's description (`POST …/agents/{agentId}/picture/generate`, ADR 0314),
 * shown to them before anything is saved: the model of `agentPictureModel` through the Model Gateway, which checks the
 * workspace's standing, the agent's budget and the person's own limit before the call and records its cost against
 * the agent and the person, as every picture. Drawn at the large avatar size. Its owner or who manages it. With no
 * image model: `agent_picture.no_image_model`.
 */
export async function generateAgentPicture(
  deps: { db: Database; gateway: Pick<ModelGateway, "availableImageModels" | "generateImages"> },
  actorId: string,
  orgId: string,
  agentId: string,
  description: string,
) {
  const said = description.trim();
  if (!said) throw new ValidationError("Describe the picture", "agent_picture.description");
  if (said.length > AGENT_PICTURE_LIMITS.descriptionChars)
    throw new ValidationError(
      `The description can be up to ${AGENT_PICTURE_LIMITS.descriptionChars} characters`,
      "agent_picture.description",
    );
  await editableAgent(deps.db, actorId, orgId, agentId);
  const model = (await agentPictureModel(deps.gateway, orgId))?.id;
  if (!model)
    throw new ValidationError("No image model: add a key that makes pictures", "agent_picture.no_image_model");
  let made: Awaited<ReturnType<ModelGateway["generateImages"]>>;
  try {
    made = await deps.gateway.generateImages({
      orgId,
      agentId,
      personId: actorId,
      request: { model, prompt: agentPicturePrompt(said), count: 1, aspect: "1:1", size: "1K" },
    });
  } catch (error) {
    if (isImageBlocked(error))
      throw new ValidationError("The image AI refused this description", "agent_picture.blocked");
    throw error;
  }
  const image = made.images[0];
  const type = image ? sniffImage(image.bytes) : null;
  if (!image || (type !== "image/png" && type !== "image/jpeg"))
    throw new ValidationError("The image AI sent no picture to use", "agent_picture.unreadable");
  // Shown at the size it will be stored at: what the person sees is what they keep.
  const drawn = hasSvgRasterizer() ? await drawAgentPicture(image.bytes, type) : null;
  const shown = drawn ? { bytes: drawn.large, type: "image/png" } : { bytes: image.bytes, type };
  return { imageBase64: Buffer.from(shown.bytes).toString("base64"), contentType: shown.type, model: made.model };
}
