import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { createMemoryBlobStore } from "@agenteschat/adapters";
import { and, eq, schema } from "@agenteschat/db";
import { agentPictureAt, agentPictureOf } from "@agenteschat/tokens/look";
import {
  AGENT_PICTURE_MODELS,
  agentPictureFile,
  agentPictureModel,
  BudgetExceededError,
  createAgent,
  createCredential,
  editAgent,
  ForbiddenError,
  generateAgentPicture,
  getAgent,
  NotFoundError,
  removeAgentPicture,
  setAgentAppearance,
  setAgentPicture,
  updateAgent,
  ValidationError,
} from "../src";
import { enableSvgRasterizer, setSvgRasterizer } from "../src/live";
import { decodePng } from "../src/office/pdf-images";
import { rgbaPng } from "../src/site-icon-picture";
import { addMember, addUser, type Fixture, setup } from "./fixtures";

/** An agent's picture (ADR 0313): who may change it, what is taken, what is stored, made by the gateway, and reset. */

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

/** resvg loads once a process: the tests before the first that draws run as a server without it. */
let drawing: Promise<boolean> | null = null;
const draws = () => {
  drawing ??= enableSvgRasterizer();
  return drawing;
};
afterAll(() => setSvgRasterizer(null));

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (b: Uint8Array) => {
  let c = 0xffffffff;
  for (const x of b) c = (CRC[(c ^ x) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** A `w`×`h` PNG in one color, with a text chunk (a camera's or an editor's words) after its header. */
function photo(w: number, h: number, said = "Author: Ana, GPS -23.55 -46.63", rgb = [200, 80, 40]) {
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) rgba.set([...rgb, 255], i * 4);
  const png = rgbaPng(rgba, w, h);
  const body = Buffer.concat([Buffer.from("tEXt", "latin1"), Buffer.from(`Comment\0${said}`, "latin1")]);
  const text = Buffer.alloc(body.length + 8);
  text.writeUInt32BE(body.length - 4, 0);
  body.copy(text, 4);
  text.writeUInt32BE(crc32(body), body.length + 4);
  // The signature (8) and IHDR (25), then the text, then the rest.
  return new Uint8Array(Buffer.concat([png.subarray(0, 33), text, png.subarray(33)]));
}

const upload = (bytes: Uint8Array, contentType = "image/png") => ({
  imageBase64: Buffer.from(bytes).toString("base64"),
  contentType,
});

/** The chunk types of a PNG, in order. */
function chunksOf(png: Uint8Array) {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const out: string[] = [];
  for (let i = 8; i + 8 <= png.length; ) {
    out.push(String.fromCharCode(...png.subarray(i + 4, i + 8)));
    i += 12 + view.getUint32(i);
  }
  return out;
}

const fileOf = (picture: string) => picture.split("/").pop() as string;

describe("who may change an agent's picture", () => {
  test("its owner or who manages it; anyone else in the workspace is refused, outsiders see no agent", async () => {
    f = await setup();
    const blobs = createMemoryBlobStore();
    const deps = { db: f.db, blobs };
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    await expect(setAgentPicture(deps, bia.id, f.org.id, f.agent.id, upload(photo(64, 64)))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(removeAgentPicture(deps, bia.id, f.org.id, f.agent.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      generateAgentPicture({ db: f.db, gateway: f.gateway }, bia.id, f.org.id, f.agent.id, "a fox"),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(f.provider.imageCalls).toHaveLength(0);

    // Bia owns her own agent and may dress it.
    const hers = await createAgent(
      f.db,
      f.owner.id,
      f.org.id,
      { name: "Bot", handle: "bot", ownerUserId: bia.id },
      { model: "claude-sonnet-5-5" },
    );
    const saved = await setAgentPicture(deps, bia.id, f.org.id, hers.id, upload(photo(64, 64)));
    expect(agentPictureOf(saved.appearance)).toBeDefined();

    // Someone of another workspace reaches no agent here.
    const stranger = await addUser(f.db, "zed");
    await expect(setAgentPicture(deps, stranger.id, f.org.id, f.agent.id, upload(photo(64, 64)))).rejects.toThrow();
  });
});

describe("what an upload may be", () => {
  test("JPEG or PNG by its bytes, up to 2 MB and 4096 pixels a side; anything else refused with its reason", async () => {
    f = await setup();
    const deps = { db: f.db, blobs: createMemoryBlobStore() };
    const refused = async (input: { imageBase64: string; contentType: string }, code: string) => {
      const error = await setAgentPicture(deps, f.owner.id, f.org.id, f.agent.id, input).catch((e) => e);
      expect(error).toBeInstanceOf(ValidationError);
      expect((error as ValidationError).code).toBe(code);
    };
    await refused({ imageBase64: "not base64!", contentType: "image/png" }, "agent_picture.not_base64");
    await refused({ imageBase64: "", contentType: "image/png" }, "agent_picture.empty");
    await refused(upload(new Uint8Array(2 * 1024 * 1024 + 1).fill(1)), "agent_picture.too_large");
    // A PNG sent as a JPEG, a GIF, a WebP, an SVG: refused by what the bytes are.
    await refused(upload(photo(8, 8), "image/jpeg"), "agent_picture.type");
    await refused(upload(new TextEncoder().encode("GIF89a\x01\0\x01\0"), "image/png"), "agent_picture.type");
    await refused(upload(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "), "image/png"), "agent_picture.type");
    await refused(upload(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>")), "agent_picture.type");
    // A header saying 5000 pixels wide is refused before anything draws it.
    const huge = rgbaPng(new Uint8Array(4 * 4 * 4), 4, 4);
    new DataView(huge.buffer, huge.byteOffset).setUint32(16, 5000);
    await refused(upload(huge), "agent_picture.too_big");
    expect(agentPictureOf((await getAgent(f.db, f.org.id, f.agent.id))?.appearance)).toBeUndefined();
  });

  test("drawn again at the avatar sizes, cropped to the middle square: nothing of the file sent is kept", async () => {
    f = await setup();
    expect(await draws()).toBe(true);
    const blobs = createMemoryBlobStore();
    const saved = await setAgentPicture({ db: f.db, blobs }, f.owner.id, f.org.id, f.agent.id, upload(photo(600, 300)));
    const picture = agentPictureOf(saved.appearance) as string;
    expect(picture).toMatch(new RegExp(`^/api/app/agent-pictures/${f.org.id}/${f.agent.id}/[0-9a-f]{16}\\.png$`));
    // Its look stays beside it (the default one here), for where the picture can't show.
    expect(saved.appearance).toMatchObject({ color: "sky", eyes: "round", accessory: "none" });
    const large = await agentPictureFile({ db: f.db, blobs }, f.owner.id, f.org.id, f.agent.id, fileOf(picture));
    const small = await agentPictureFile(
      { db: f.db, blobs },
      f.owner.id,
      f.org.id,
      f.agent.id,
      fileOf(agentPictureAt(picture, 24)),
    );
    for (const [file, side] of [
      [large, 384],
      [small, 128],
    ] as const) {
      expect(file.contentType).toBe("image/png");
      const drawn = decodePng(file.body);
      expect([drawn?.width, drawn?.height]).toEqual([side, side]);
      expect(chunksOf(file.body)).not.toContain("tEXt");
      expect(Buffer.from(file.body).toString("latin1")).not.toContain("Ana");
    }
  });

  test("a file that can't be read once drawn is refused, and nothing is stored", async () => {
    f = await setup();
    expect(await draws()).toBe(true);
    const blobs = createMemoryBlobStore();
    // A PNG's header over bytes that are no image.
    const broken = new Uint8Array([...photo(32, 32).subarray(0, 33), ...new Uint8Array(64).fill(7)]);
    const error = await setAgentPicture({ db: f.db, blobs }, f.owner.id, f.org.id, f.agent.id, upload(broken)).catch(
      (e) => e,
    );
    expect((error as ValidationError).code).toBe("agent_picture.unreadable");
    expect(await blobs.list(`agent-pictures/${f.org.id}/`)).toEqual([]);
  });
});

describe("serving, replacing and going back to the symbol", () => {
  test("members get the current files only; a new picture, a new look and reset each leave the old files behind", async () => {
    f = await setup();
    const blobs = createMemoryBlobStore();
    const deps = { db: f.db, blobs };
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    const zed = await addUser(f.db, "zed");
    await setAgentAppearance(f.db, f.owner.id, f.org.id, f.agent.id, { color: "teal", eyes: "happy" });

    const first = agentPictureOf(
      (await setAgentPicture(deps, f.owner.id, f.org.id, f.agent.id, upload(photo(64, 64)))).appearance,
    ) as string;
    // Any member sees it; someone outside the workspace, or a made-up file, gets nothing.
    expect((await agentPictureFile(deps, bia.id, f.org.id, f.agent.id, fileOf(first))).body.length).toBeGreaterThan(0);
    await expect(agentPictureFile(deps, zed.id, f.org.id, f.agent.id, fileOf(first))).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(agentPictureFile(deps, bia.id, f.org.id, f.agent.id, "../../x.png")).rejects.toBeInstanceOf(
      NotFoundError,
    );

    // A second picture keeps the look the person chose and replaces the first one's files.
    const second = await setAgentPicture(
      deps,
      f.owner.id,
      f.org.id,
      f.agent.id,
      upload(photo(80, 80, "other", [20, 90, 200])),
    );
    expect(second.appearance).toMatchObject({ color: "teal", eyes: "happy", accessory: "none" });
    const now = agentPictureOf(second.appearance) as string;
    expect(now).not.toBe(first);
    await expect(agentPictureFile(deps, bia.id, f.org.id, f.agent.id, fileOf(first))).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(await blobs.list(`agent-pictures/${f.org.id}/${f.agent.id}/`)).toHaveLength(2);

    // Back to the symbol: the picture goes, its look stays, the files go. Audited both ways.
    const removed = await removeAgentPicture(deps, f.owner.id, f.org.id, f.agent.id);
    expect(removed.appearance).toEqual({ color: "teal", eyes: "happy", accessory: "none" });
    expect(await blobs.list(`agent-pictures/${f.org.id}/${f.agent.id}/`)).toEqual([]);
    const audit = await f.db
      .select({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.orgId, f.org.id), eq(schema.auditLog.targetId, f.agent.id)));
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining(["agent.picture_changed", "agent.picture_removed"]),
    );

    // A new look picked on its page drops the picture, as picking the symbol means seeing it.
    await setAgentPicture(deps, f.owner.id, f.org.id, f.agent.id, upload(photo(64, 64)));
    const relooked = await editAgent({ db: f.db, blobs }, f.owner.id, f.org.id, f.agent.id, {
      appearance: { color: "rose", eyes: "dots", accessory: "crown", picture: "/api/app/agent-pictures/forged.png" },
    } as Parameters<typeof editAgent>[4]);
    expect(relooked.appearance).toEqual({ color: "rose", eyes: "dots", accessory: "crown" });
    expect(await blobs.list(`agent-pictures/${f.org.id}/${f.agent.id}/`)).toEqual([]);

    // Reset: the default look, no picture.
    await setAgentPicture(deps, f.owner.id, f.org.id, f.agent.id, upload(photo(64, 64)));
    const reset = await editAgent({ db: f.db, blobs }, f.owner.id, f.org.id, f.agent.id, { appearance: null });
    expect(reset.appearance).toBeNull();
    expect(await blobs.list(`agent-pictures/${f.org.id}/${f.agent.id}/`)).toEqual([]);
  });
});

describe("the image model a picture is made with", () => {
  const with_ = (ids: string[]) => ({ availableImageModels: async () => ids });
  test("per provider its low, fixed-price model, before the catalog's first; else the workspace's own; else none", async () => {
    expect(AGENT_PICTURE_MODELS[0]).toBe("gemini-nano-banana-2.1");
    expect(await agentPictureModel(with_(["gpt-image-2", "gpt-image-1-mini", "gpt-image-2.5-flare"]), "o")).toEqual({
      id: "gpt-image-1-mini",
      label: "GPT Image 1 Mini",
    });
    expect(
      (
        await agentPictureModel(
          with_(["openrouter:openai/gpt-image-2", "openrouter:google/gemini-2.5-flash-image"]),
          "o",
        )
      )?.id,
    ).toBe("openrouter:google/gemini-2.5-flash-image");
    // Gemini first when a workspace has several keys.
    expect((await agentPictureModel(with_(["gpt-image-1-mini", "gemini-nano-banana-2.1"]), "o"))?.id).toBe(
      "gemini-nano-banana-2.1",
    );
    const own = "custom:00000000-0000-4000-8000-000000000123:flux-schnell";
    expect(await agentPictureModel(with_([own]), "o")).toEqual({ id: own, label: "flux-schnell" });
    expect(await agentPictureModel(with_([]), "o")).toBeNull();
  });
});

describe("a picture made from a description", () => {
  test("without an image model: says so, and calls nothing", async () => {
    f = await setup();
    const error = await generateAgentPicture(
      { db: f.db, gateway: f.gateway },
      f.owner.id,
      f.org.id,
      f.agent.id,
      "a fox",
    ).catch((e) => e);
    expect((error as ValidationError).code).toBe("agent_picture.no_image_model");
    expect(f.provider.imageCalls).toHaveLength(0);
  });

  test("the workspace's default image model through the gateway: one square, its cost on the agent and the person", async () => {
    f = await setup();
    await createCredential(f.db, f.keyWrapper, f.owner.id, f.org.id, {
      provider: "gemini",
      label: "pictures",
      apiKey: "AQ.gemini-test-key-1234",
    });
    const made = await generateAgentPicture(
      { db: f.db, gateway: f.gateway },
      f.owner.id,
      f.org.id,
      f.agent.id,
      "  a red fox in a scarf  ",
    );
    expect(made.model).toBe("gemini-nano-banana-2.1");
    expect(made.contentType).toBe("image/png");
    const sent = f.provider.imageCalls.at(-1);
    expect(sent?.request).toMatchObject({ count: 1, aspect: "1:1", size: "1K" });
    expect(sent?.request.prompt).toContain("a red fox in a scarf");
    const rows = await f.db
      .select()
      .from(schema.usageRecords)
      .where(and(eq(schema.usageRecords.orgId, f.org.id), eq(schema.usageRecords.kind, "image")));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ agentId: f.agent.id, personId: f.owner.id, provider: "gemini" });
    expect(rows[0]?.costNanoUsd).toBeGreaterThan(0);
    // Nothing saved until the person uses it.
    expect(agentPictureOf((await getAgent(f.db, f.org.id, f.agent.id))?.appearance)).toBeUndefined();
  });

  test("an agent past its budget makes none", async () => {
    f = await setup();
    await createCredential(f.db, f.keyWrapper, f.owner.id, f.org.id, {
      provider: "gemini",
      label: "pictures",
      apiKey: "AQ.gemini-test-key-1234",
    });
    await updateAgent(f.db, f.owner.id, f.org.id, f.agent.id, { monthlyBudgetNanoUsd: 1 });
    await expect(
      generateAgentPicture({ db: f.db, gateway: f.gateway }, f.owner.id, f.org.id, f.agent.id, "a fox"),
    ).rejects.toBeInstanceOf(BudgetExceededError);
    expect(f.provider.imageCalls).toHaveLength(0);
  });
});
