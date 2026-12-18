import {
  createIssueSync,
  deleteIssueSync,
  ISSUE_SYNC_ITERATIONS,
  listIssueSyncs,
  runIssueSyncNow,
  updateIssueSync,
} from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import {
  type AppDeps,
  body,
  createAppRouter,
  errors,
  json,
  noContent,
  OrgParams,
  requireSession,
  security,
} from "./context";

/** The task board mirroring Azure DevOps work items (ADR 0315): a board project's syncs. */
const tags = ["Issues"];
const SyncParams = OrgParams.extend({ syncId: z.uuid() });
const Iterations = z.enum(ISSUE_SYNC_ITERATIONS).openapi({
  description:
    "`current_next`: the default team's current sprint and the next one. `all_open`: every work item not in a Completed or Removed state.",
});
const Types = z
  .array(z.string().min(1).max(128))
  .min(1)
  .max(10)
  .openapi({ description: "Work item types by their names in the project's process. Default User Story and Bug." });

const IssueSync = z
  .object({
    id: z.uuid(),
    project: z.object({ id: z.uuid(), name: z.string(), color: z.string(), archived: z.boolean() }),
    connection: z.object({
      id: z.uuid(),
      label: z.string(),
      account: z.string().nullable(),
      status: z.enum(["active", "needs_reconnect", "revoked"]),
    }),
    adoProject: z.string().openapi({ description: "The Azure DevOps project's name." }),
    areaPath: z.string().nullable().openapi({ description: "Only work items under this area path; null: all." }),
    iterations: Iterations,
    types: z.array(z.string()),
    channelId: z.uuid().nullable().openapi({ description: "Its tasks are seen by this conversation's people." }),
    active: z.boolean(),
    lastSyncedAt: z.string().nullable(),
    lastError: z.string().nullable().openapi({ description: "Why its last run failed; null after a good one." }),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi("IssueSync");

const Fields = {
  projectId: z.uuid().openapi({ description: "The board project its tasks go in." }),
  connectionId: z.uuid().openapi({ description: "One of the workspace's Azure DevOps connections (the team's)." }),
  adoProject: z.string().min(1).max(256),
  areaPath: z.string().max(512).nullable(),
  iterations: Iterations,
  types: Types,
  channelId: z.uuid().nullable(),
  active: z.boolean(),
};

export function issueSyncRoutes(deps: AppDeps) {
  const { db } = deps;
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/issue-syncs",
      tags,
      security,
      summary: "The board's syncs with Azure DevOps (a project's with `projectId`)",
      request: { params: OrgParams, query: z.object({ projectId: z.uuid().optional() }) },
      responses: { 200: json(z.object({ syncs: z.array(IssueSync) })), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const syncs = await listIssueSyncs(db, c.get("user").id, orgId, c.req.valid("query"));
      return c.json({ syncs }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/issue-syncs",
      tags,
      security,
      summary: "Sync a board project with an Azure DevOps scope (who manages connectors); it runs at once",
      description:
        "`issue_sync.taken`: that connection, project and area path are synced already. `issue_sync.connection`: not a live Azure DevOps connection of the team.",
      request: {
        params: OrgParams,
        body: body(
          z.object({
            projectId: Fields.projectId,
            connectionId: Fields.connectionId,
            adoProject: Fields.adoProject,
            areaPath: Fields.areaPath.optional(),
            iterations: Fields.iterations.optional(),
            types: Fields.types.optional(),
            channelId: Fields.channelId.optional(),
            active: Fields.active.optional(),
          }),
        ),
      },
      responses: { 201: json(IssueSync, "Created"), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await createIssueSync(db, c.get("user").id, orgId, c.req.valid("json")), 201);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/organizations/{orgId}/issue-syncs/{syncId}",
      tags,
      security,
      summary: "Change a sync (who manages connectors): from its next run",
      request: {
        params: SyncParams,
        body: body(
          z.object({
            projectId: Fields.projectId.optional(),
            connectionId: Fields.connectionId.optional(),
            adoProject: Fields.adoProject.optional(),
            areaPath: Fields.areaPath.optional(),
            iterations: Fields.iterations.optional(),
            types: Fields.types.optional(),
            channelId: Fields.channelId.optional(),
            active: Fields.active.optional(),
          }),
        ),
      },
      responses: { 200: json(IssueSync), ...errors },
    }),
    async (c) => {
      const { orgId, syncId } = c.req.valid("param");
      return c.json(await updateIssueSync(db, c.get("user").id, orgId, syncId, c.req.valid("json")), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/issue-syncs/{syncId}",
      tags,
      security,
      summary: "Remove a sync (who manages connectors). Its tasks stay on the board as ordinary tasks",
      request: { params: SyncParams },
      responses: { 204: noContent[204], ...errors },
    }),
    async (c) => {
      const { orgId, syncId } = c.req.valid("param");
      await deleteIssueSync(db, c.get("user").id, orgId, syncId);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/issue-syncs/{syncId}/run",
      tags,
      security,
      summary: "Sync now (who manages connectors): queues a run at once",
      description: "`issue_sync.inactive`: the sync is off.",
      request: { params: SyncParams },
      responses: { 202: json(IssueSync, "Queued"), ...errors },
    }),
    async (c) => {
      const { orgId, syncId } = c.req.valid("param");
      return c.json(await runIssueSyncNow(db, c.get("user").id, orgId, syncId), 202);
    },
  );

  return app;
}
