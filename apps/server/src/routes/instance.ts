import { countUsers, HOST_LOGO_PATH, hostLogoFile, hostLook, isAgentesCloud } from "@agenteschat/engine";
import { appLocale, DEFAULT_LOCALE } from "@agenteschat/i18n/locale";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { authUiConfig, signupOpen } from "../auth";
import { brandLegal } from "../brand";
import { apiError, errorResponse } from "../http/errors";
import { imageFile } from "../http/image-file";
import type { AppDeps } from "./app/context";

/**
 * The app API contract this server speaks and the oldest one it still serves. Raise `API` when the phone or
 * desktop app needs something new from the server; raise `MIN_API` only when older apps can no longer work
 * with it, since they then ask to be updated.
 */
const API = 1;
const MIN_API = 1;

const InstanceResponse = z
  .object({
    name: z.literal("agentes.chat"),
    version: z.string(),
    api: z.number().int().openapi({ description: "The app API contract this server speaks." }),
    minApi: z.number().int().openapi({ description: "The oldest app API contract it still serves." }),
    url: z
      .string()
      .openapi({ description: "This server's own address (`PUBLIC_URL`).", example: "https://chat.example.com" }),
    sourceUrl: z.string().openapi({
      description: "Where to get this server's source code (`SOURCE_URL`, AGPL-3.0 section 13).",
      example: "https://github.com/agentes-chat/agentes-chat",
    }),
    signIn: z.object({ email: z.boolean(), google: z.boolean(), github: z.boolean(), apple: z.boolean() }),
    signup: z.enum(["open", "invite"]).openapi({ description: "`invite`: only people with an invitation sign up." }),
    ownerClaim: z.boolean().openapi({
      description: "No account yet, and only the owner link (`/owner#claim=…`) creates the first one.",
    }),
    cloud: z.boolean().openapi({
      description:
        "One of agentes.chat's own servers (`PUBLIC_URL` on agentes.chat): `/terms` and `/privacy` show agentes.chat Cloud's Terms and Privacy Policy.",
    }),
    legal: z.boolean().openapi({
      description:
        "This server runs a brand of its own with its operator's terms and privacy policy (ADR 0316): `/terms` and `/privacy` show them, read from `GET /api/legal/{kind}`.",
    }),
  })
  .openapi("Instance");

const LegalBlock = z.union([z.string(), z.object({ list: z.array(z.string()) })]);
const LegalResponse = z
  .object({
    title: z.string(),
    summary: z.string(),
    courtesy: z.string().optional(),
    updated: z.string().openapi({ example: "2026-12-17" }),
    sections: z.array(z.object({ id: z.string(), heading: z.string(), blocks: z.array(LegalBlock) })),
  })
  .openapi("LegalDocument");

const legalRoute = createRoute({
  method: "get",
  path: "/legal/{kind}",
  tags: ["System"],
  summary: "This server's own terms or privacy policy",
  description:
    "Public. On a server with a brand of its own (ADR 0316), its operator's document in `locale`, else in English, else in the first language it was written in. 404 everywhere else.",
  request: {
    params: z.object({ kind: z.enum(["terms", "privacy"]) }),
    query: z.object({ locale: z.string().max(20).optional() }),
  },
  responses: {
    200: { description: "OK", content: { "application/json": { schema: LegalResponse } } },
    404: errorResponse("No brand of its own here"),
  },
});

const route = createRoute({
  method: "get",
  path: "/instance",
  tags: ["System"],
  summary: "What this server is",
  description:
    "Public, nothing secret. The phone and desktop apps check it before using a server: that it is agentes.chat, on an API they speak, and how people sign in.",
  responses: { 200: { description: "OK", content: { "application/json": { schema: InstanceResponse } } } },
});

export function registerInstance(api: OpenAPIHono, deps: AppDeps, version: string) {
  api.openapi(legalRoute, (c) => {
    const { kind } = c.req.valid("param");
    if (!deps.brand) return apiError(c, 404, "not_found", "Not found");
    const locale = appLocale([c.req.valid("query").locale]) ?? DEFAULT_LOCALE;
    return c.json(brandLegal(deps.brand, kind, locale), 200);
  });

  // The desktop app's web view (origin `tauri://localhost`) reads it with fetch: public data, no credentials.
  api.use("/instance", async (c, next) => {
    await next();
    c.res.headers.set("access-control-allow-origin", "*");
  });

  // A registered host's logo (ADR 0194), for its pages before sign-in: the request's own host's, never another's.
  api.get(HOST_LOGO_PATH.replace(/^\/api/, ""), async (c) => {
    const file = await hostLogoFile({ db: deps.db, blobs: deps.adapters.platformBlobs }, c.req.header("host"));
    if (!file) return apiError(c, 404, "not_found", "Not found");
    return imageFile(file, { "cache-control": "public, max-age=300", "cross-origin-resource-policy": "same-origin" });
  });

  api.openapi(route, async (c) => {
    const { config } = deps;
    const users = await countUsers(deps.db);
    const open = await signupOpen(deps.db, config, users);
    return c.json(
      {
        name: "agentes.chat" as const,
        version,
        api: API,
        minApi: MIN_API,
        url: new URL(config.PUBLIC_URL).origin,
        sourceUrl: config.SOURCE_URL,
        signIn: {
          email: true,
          ...authUiConfig(config, Boolean(await hostLook(deps.db, c.req.header("host")))).socialProviders,
        },
        signup: open ? ("open" as const) : ("invite" as const),
        ownerClaim: users === 0 && Boolean(config.OWNER_CLAIM_SHA256),
        cloud: isAgentesCloud(config.PUBLIC_URL),
        legal: Boolean(deps.brand),
      },
      200,
    );
  });
}
