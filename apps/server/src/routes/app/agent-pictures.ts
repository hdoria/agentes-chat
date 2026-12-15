import {
  agentPictureFile,
  agentPictureModelFor,
  generateAgentPicture,
  removeAgentPicture,
  setAgentPicture,
} from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { apiError, errorResponse } from "../../http/errors";
import { imageFile } from "../../http/image-file";
import { type AppDeps, body, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";
import { AgentAppearance } from "./schemas";

const tags = ["Agents"];

const AgentParams = OrgParams.extend({ agentId: z.uuid() });

/** Pictures set per agent in an hour: each one makes every member's apps read the agents again. */
export const AGENT_PICTURES_PER_HOUR = { limit: 20, windowMs: 3600_000 };
/** Pictures one person may have made in an hour (each is a paid call), as for a canvas's Try again (ADR 0197). */
export const AGENT_PICTURE_GENERATIONS_PER_HOUR = { limit: 30, windowMs: 3600_000 };

const Look = z.object({ appearance: AgentAppearance.nullable() });

/**
 * An agent's picture (ADR 0313): set from an upload or a generated picture, taken away, made from a description, and
 * its files for the workspace's members. Who may: the agent's owner or who manages it, as for its look.
 */
export function agentPictureRoutes(deps: AppDeps) {
  const { db } = deps;
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  app.use("/agent-pictures/*", requireSession(deps.auth));
  const blobs = deps.adapters.platformBlobs;

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/agents/{agentId}/picture",
      tags,
      security,
      summary: "Show a picture in place of the agent's symbol (JPEG or PNG up to 2 MB)",
      description:
        "Checked by its bytes, then drawn again by the server at the avatar sizes, so nothing of the file sent (its metadata) is kept. The symbol's look stays and shows where the picture can't. A new look (`PATCH …/agents/{agentId}` with `appearance`) drops the picture.",
      request: {
        params: AgentParams,
        body: body(
          z.object({
            imageBase64: z
              .string()
              .min(1)
              .max(3_000_000)
              .openapi({ description: "The image bytes in base64 (a data: URL prefix is accepted)." }),
            contentType: z.enum(["image/jpeg", "image/png"]),
          }),
        ),
      },
      responses: { 200: json(Look), 429: errorResponse("Too many picture changes"), ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      const limit = await deps.adapters.rateLimiter.consume(`agent-picture:${agentId}`, AGENT_PICTURES_PER_HOUR);
      if (!limit.allowed) return apiError(c, 429, "rate_limited", "Too many picture changes. Try again later.");
      const agent = await setAgentPicture(
        { db, blobs, pubsub: deps.adapters.pubsub },
        c.get("user").id,
        orgId,
        agentId,
        c.req.valid("json"),
      );
      return c.json({ appearance: agent.appearance as z.infer<typeof AgentAppearance> | null }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/agents/{agentId}/picture",
      tags,
      security,
      summary: "Show the agent's symbol again, in the look it had",
      request: { params: AgentParams },
      responses: { 200: json(Look), ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      const agent = await removeAgentPicture(
        { db, blobs, pubsub: deps.adapters.pubsub },
        c.get("user").id,
        orgId,
        agentId,
      );
      return c.json({ appearance: agent.appearance as z.infer<typeof AgentAppearance> | null }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/agents/{agentId}/picture/model",
      tags,
      security,
      summary: "The image model the agent's picture would be made with now",
      description:
        "Per provider its established model at a low, fixed price for one square picture (`AGENT_PICTURE_MODELS`, ADR 0313), else the workspace's first image model. Null: no key for an image AI, so no picture can be made.",
      request: { params: AgentParams },
      responses: {
        200: json(z.object({ model: z.object({ id: z.string(), label: z.string() }).nullable() })),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      const gateway = deps.extras?.context?.gateway ?? null;
      const model = await agentPictureModelFor({ db, gateway }, c.get("user").id, orgId, agentId);
      return c.json({ model }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/agents/{agentId}/picture/generate",
      tags,
      security,
      summary: "Make a picture for the agent from a description, to look at before saving it",
      description:
        "Made by the model `GET …/picture/model` names, through the Model Gateway: the agent's budget and your own limit are checked first, and the cost is recorded against both. Nothing is saved: send the picture to `PUT …/picture` to use it. No image model: 400 `agent_picture.no_image_model`.",
      request: {
        params: AgentParams,
        body: body(z.object({ description: z.string().trim().min(1).max(600) })),
      },
      responses: {
        200: json(
          z.object({
            imageBase64: z.string(),
            contentType: z.string(),
            model: z.string().openapi({ description: "The image model that made it." }),
          }),
        ),
        429: errorResponse("Too many pictures asked for (`agent_picture.rate`)"),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      const userId = c.get("user").id;
      const gateway = deps.extras?.context?.gateway;
      if (!gateway)
        return apiError(c, 400, "agent_picture.no_image_model", "No image model: add a key that makes pictures");
      const limit = await deps.adapters.rateLimiter.consume(
        `agent-picture-generate:${userId}`,
        AGENT_PICTURE_GENERATIONS_PER_HOUR,
      );
      if (!limit.allowed)
        return apiError(c, 429, "agent_picture.rate", "You asked for a lot of pictures in the last hour.");
      const made = await generateAgentPicture({ db, gateway }, userId, orgId, agentId, c.req.valid("json").description);
      return c.json(made, 200);
    },
  );

  // A picture's file, for the workspace's members. Named by its content hash: a new picture gets a new address.
  app.get("/agent-pictures/:orgId/:agentId/:file", async (c) =>
    imageFile(
      await agentPictureFile(
        { db, blobs },
        c.get("user").id,
        c.req.param("orgId"),
        c.req.param("agentId"),
        c.req.param("file"),
      ),
    ),
  );

  return app;
}
