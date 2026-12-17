import { and, type Database, desc, eq, inArray, isNull, not, notInArray, schema, sql } from "@agenteschat/db";
import { recordAudit } from "./audit";
import { UUID } from "./authority";
import { requireChannelAccess } from "./channels";
import { type ConnectionSecret, type ConnectorDeps, connectionSecret, markToReconnect } from "./connectors/connections";
import {
  AZURE_DEVOPS_API,
  ado,
  azureDevOpsOrgOf,
  azureDevOpsOrgUrl,
  linkOf,
  list,
  record,
  seg,
  tagsOf,
  textOf,
} from "./connectors/native/azure-devops";
import { NativeError } from "./connectors/native/types";
import { ConflictError, isUniqueViolation, NotFoundError, ValidationError } from "./errors";
import { publishListChanged } from "./events";
import { assigneesOfIssue, sameAssignees } from "./issue-assignees";
import { type IssueProjectRef, projectForTask, projectRef } from "./issue-projects";
import {
  canSee,
  cleanLabels,
  createIssue,
  type IssueActor,
  type IssueDeps,
  type IssueMirror,
  type IssuePriority,
  type IssueSource,
  type IssueStatus,
  updateIssue,
  type WorkActor,
} from "./issues";
import { getMembership, requireActiveMembership, requirePermission } from "./organizations";
import { enqueue } from "./outbox";
import { closedOrg } from "./standing";

/**
 * The task board mirroring Azure DevOps work items (ADR 0315): one way, from Azure DevOps. A sync links a board project
 * to one scope of a connection's organization; each run reads that scope's work items and writes the tasks whose work
 * item changed there (`System.Rev`), as the sync itself (`{ type: "sync" }`: no agent started, no routine fired).
 */

const { issueSyncs, issues, issueProjects, connectorConnections, organizations, organizationMembers, users } = schema;

/** The outbox job that runs one sync (ADR 0315 §5, ADR 0005). */
export const ISSUE_SYNC_JOB = "issue_sync.pull";
/** How often each active sync runs. */
export const ISSUE_SYNC_EVERY_MS = 5 * 60_000;
/** A batch read takes at most 200 ids. */
const BATCH = 200;
/** The most work items one sync mirrors: the ones changed most recently. */
export const ISSUE_SYNC_MAX_ITEMS = 1_000;
const TYPES_MAX = 10;
const KIND = "azure_devops" as const;
const CONNECTOR = "azure-devops";

export const ISSUE_SYNC_ITERATIONS = ["current_next", "all_open"] as const;
export type IssueSyncIterations = (typeof ISSUE_SYNC_ITERATIONS)[number];
export const ISSUE_SYNC_DEFAULT_TYPES = ["User Story", "Bug"];

export interface IssueSyncDeps extends IssueDeps {
  /** The connection's token and the network (`http`, a fake in tests). */
  connectors: ConnectorDeps;
  /** Where a run's unexpected failure is told whoever runs the server, with its ids; the board shows only its words. */
  log?: { warn(message: string, data?: Record<string, unknown>): void };
}

export interface IssueSyncView {
  id: string;
  project: IssueProjectRef;
  connection: {
    id: string;
    label: string;
    /** The account Azure DevOps named for its token ("acme (Ana)"). */
    account: string | null;
    /** `revoked`: removed from the workspace; the sync fails until it is moved to another connection. */
    status: "active" | "needs_reconnect" | "revoked";
  };
  adoProject: string;
  areaPath: string | null;
  iterations: IssueSyncIterations;
  types: string[];
  channelId: string | null;
  active: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface IssueSyncInput {
  projectId: string;
  connectionId: string;
  adoProject: string;
  areaPath?: string | null;
  iterations?: IssueSyncIterations;
  types?: string[];
  channelId?: string | null;
  active?: boolean;
}

type SyncRow = typeof issueSyncs.$inferSelect;
type ConnectionRow = typeof connectorConnections.$inferSelect;

// ── Managing syncs (ADR 0315 §6) ──────────────────────────────────────────────

async function viewsOf(db: Database, rows: SyncRow[]): Promise<IssueSyncView[]> {
  if (rows.length === 0) return [];
  const [projects, connections] = await Promise.all([
    db
      .select()
      .from(issueProjects)
      .where(
        inArray(
          issueProjects.id,
          rows.map((r) => r.projectId),
        ),
      ),
    db
      .select()
      .from(connectorConnections)
      .where(
        inArray(
          connectorConnections.id,
          rows.map((r) => r.connectionId),
        ),
      ),
  ]);
  const projectById = new Map(projects.map((p) => [p.id, p]));
  const connectionById = new Map(connections.map((c) => [c.id, c]));
  return rows.flatMap((r) => {
    const project = projectById.get(r.projectId);
    const c = connectionById.get(r.connectionId);
    if (!project || !c) return [];
    return [
      {
        id: r.id,
        project: projectRef(project),
        connection: {
          id: c.id,
          label: c.label,
          account: c.accountLabel,
          status: c.revokedAt ? "revoked" : c.status === "needs_reconnect" ? "needs_reconnect" : "active",
        },
        adoProject: r.adoProject,
        areaPath: r.areaPath,
        iterations: r.iterations as IssueSyncIterations,
        types: r.types,
        channelId: r.channelId,
        active: r.active,
        lastSyncedAt: r.lastSyncedAt?.toISOString() ?? null,
        lastError: r.lastError,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      },
    ];
  });
}

/** The workspace's syncs (a project's with `projectId`): any member reads them, as the board says what they mirror. */
export async function listIssueSyncs(
  db: Database,
  userId: string,
  orgId: string,
  filters: { projectId?: string } = {},
): Promise<IssueSyncView[]> {
  await requireActiveMembership(db, userId, orgId);
  const rows = await db
    .select()
    .from(issueSyncs)
    .where(
      and(
        eq(issueSyncs.orgId, orgId),
        filters.projectId && UUID.test(filters.projectId) ? eq(issueSyncs.projectId, filters.projectId) : undefined,
      ),
    )
    .orderBy(desc(issueSyncs.createdAt));
  return viewsOf(db, rows);
}

async function syncOf(db: Database, orgId: string, syncId: string) {
  const [row] = UUID.test(syncId)
    ? await db
        .select()
        .from(issueSyncs)
        .where(and(eq(issueSyncs.orgId, orgId), eq(issueSyncs.id, syncId)))
    : [];
  if (!row) throw new NotFoundError("Sync not found");
  return row;
}

async function viewOf(db: Database, row: SyncRow) {
  const [view] = await viewsOf(db, [row]);
  if (!view) throw new NotFoundError("Sync not found");
  return view;
}

/** A live Azure DevOps connection of the workspace's team: a sync's runs read with it while nobody watches. */
async function syncConnection(db: Database, orgId: string, connectionId: string) {
  const [c] = UUID.test(connectionId)
    ? await db
        .select()
        .from(connectorConnections)
        .where(
          and(
            eq(connectorConnections.orgId, orgId),
            eq(connectorConnections.id, connectionId),
            isNull(connectorConnections.revokedAt),
          ),
        )
    : [];
  if (!c || c.connector !== CONNECTOR) {
    throw new ValidationError("Choose one of the workspace's Azure DevOps connections", "issue_sync.connection");
  }
  // A person's own token would mirror what only they reach to the whole board.
  if (c.ownerUserId) {
    throw new ValidationError("Choose a connection of the team, not a personal one", "issue_sync.connection_personal");
  }
  return c;
}

const cleanText = (v: string | null | undefined, max: number, what: string) => {
  const s = (v ?? "").trim();
  if (s.length > max) throw new ValidationError(`${what} is too long`);
  return s;
};

function cleanTypes(types: string[] | undefined) {
  const out = [...new Set((types ?? ISSUE_SYNC_DEFAULT_TYPES).map((t) => cleanText(t, 128, "A work item type")))]
    .filter(Boolean)
    .slice(0, TYPES_MAX);
  if (out.length === 0) throw new ValidationError("Choose at least one work item type");
  return out;
}

function cleanIterations(v: string | undefined): IssueSyncIterations {
  const out = v ?? "current_next";
  if (!(ISSUE_SYNC_ITERATIONS as readonly string[]).includes(out)) throw new ValidationError("invalid iterations");
  return out as IssueSyncIterations;
}

/** A channel whose people see the tasks: one of the workspace's that the person making the sync is in. */
async function syncChannel(db: Database, userId: string, orgId: string, channelId: string | null | undefined) {
  if (!channelId) return null;
  if (!UUID.test(channelId)) throw new ValidationError("That channel does not exist");
  await requireChannelAccess(db, userId, orgId, channelId).catch(() => {
    throw new ValidationError("That channel does not exist");
  });
  return channelId;
}

function conflictOf(error: unknown): never {
  if (isUniqueViolation(error)) {
    throw new ConflictError(
      "That Azure DevOps project and area are already synced through this connection",
      "issue_sync.taken",
    );
  }
  throw error;
}

/** Makes a sync (who manages connectors) and runs it at once. */
export async function createIssueSync(
  db: Database,
  userId: string,
  orgId: string,
  input: IssueSyncInput,
): Promise<IssueSyncView> {
  await requirePermission(db, userId, orgId, "manage_connectors");
  const project = await projectForTask(db, orgId, input.projectId);
  const connection = await syncConnection(db, orgId, input.connectionId);
  const adoProject = cleanText(input.adoProject, 256, "The Azure DevOps project");
  if (!adoProject) throw new ValidationError("Name the Azure DevOps project");
  const areaPath = cleanText(input.areaPath, 512, "The area path") || null;
  const channelId = await syncChannel(db, userId, orgId, input.channelId);
  const row = await db
    .transaction(async (tx) => {
      const [made] = await tx
        .insert(issueSyncs)
        .values({
          orgId,
          projectId: project.id,
          connectionId: connection.id,
          adoProject,
          areaPath,
          iterations: cleanIterations(input.iterations),
          types: cleanTypes(input.types),
          channelId,
          active: input.active ?? true,
          createdByUserId: userId,
        })
        .returning();
      if (!made) throw new Error("sync insert returned nothing");
      await recordAudit(tx, {
        orgId,
        actor: { type: "person", id: userId },
        action: "issue_sync.created",
        target: { type: "issue_sync", id: made.id },
        details: { projectId: project.id, connectionId: connection.id, adoProject, areaPath },
      });
      if (made.active) await enqueueRun(tx, made);
      return made;
    })
    .catch(conflictOf);
  return viewOf(db, row);
}

/** Changes a sync; what it changes applies from its next run. */
export async function updateIssueSync(
  db: Database,
  userId: string,
  orgId: string,
  syncId: string,
  patch: Partial<IssueSyncInput>,
): Promise<IssueSyncView> {
  await requirePermission(db, userId, orgId, "manage_connectors");
  const current = await syncOf(db, orgId, syncId);
  const set: Partial<typeof issueSyncs.$inferInsert> = { updatedAt: new Date() };
  if (patch.projectId !== undefined && patch.projectId !== current.projectId) {
    set.projectId = (await projectForTask(db, orgId, patch.projectId)).id;
  }
  if (patch.connectionId !== undefined && patch.connectionId !== current.connectionId) {
    const next = await syncConnection(db, orgId, patch.connectionId);
    const [was] = await db
      .select({ serverUrl: connectorConnections.serverUrl })
      .from(connectorConnections)
      .where(eq(connectorConnections.id, current.connectionId));
    // Its tasks are keyed by the organization: another one would mirror the whole scope a second time.
    if (was && azureDevOpsOrgOf(was.serverUrl)?.toLowerCase() !== azureDevOpsOrgOf(next.serverUrl)?.toLowerCase()) {
      throw new ValidationError(
        "That account is of another Azure DevOps organization: make a new sync for it.",
        "issue_sync.other_organization",
      );
    }
    set.connectionId = next.id;
  }
  if (patch.adoProject !== undefined) {
    const adoProject = cleanText(patch.adoProject, 256, "The Azure DevOps project");
    if (!adoProject) throw new ValidationError("Name the Azure DevOps project");
    set.adoProject = adoProject;
  }
  if (patch.areaPath !== undefined) set.areaPath = cleanText(patch.areaPath, 512, "The area path") || null;
  if (patch.iterations !== undefined) set.iterations = cleanIterations(patch.iterations);
  if (patch.types !== undefined) set.types = cleanTypes(patch.types);
  if (patch.channelId !== undefined && patch.channelId !== current.channelId) {
    set.channelId = await syncChannel(db, userId, orgId, patch.channelId);
  }
  if (patch.active !== undefined) set.active = patch.active;
  const row = await db
    .transaction(async (tx) => {
      const [updated] = await tx.update(issueSyncs).set(set).where(eq(issueSyncs.id, current.id)).returning();
      if (!updated) throw new NotFoundError("Sync not found");
      await recordAudit(tx, {
        orgId,
        actor: { type: "person", id: userId },
        action: "issue_sync.updated",
        target: { type: "issue_sync", id: updated.id },
        details: { fields: Object.keys(set).filter((k) => k !== "updatedAt") },
      });
      // Turned back on, it runs at once.
      if (updated.active && !current.active) await enqueueRun(tx, updated, `on:${Date.now()}`);
      return updated;
    })
    .catch(conflictOf);
  return viewOf(db, row);
}

/** Removes a sync: its tasks stay on the board as ordinary tasks (ADR 0315 §6). */
export async function deleteIssueSync(db: Database, userId: string, orgId: string, syncId: string) {
  await requirePermission(db, userId, orgId, "manage_connectors");
  const current = await syncOf(db, orgId, syncId);
  await db.transaction(async (tx) => {
    await tx.delete(issueSyncs).where(eq(issueSyncs.id, current.id));
    await recordAudit(tx, {
      orgId,
      actor: { type: "person", id: userId },
      action: "issue_sync.deleted",
      target: { type: "issue_sync", id: current.id },
      details: { projectId: current.projectId, adoProject: current.adoProject, areaPath: current.areaPath },
    });
  });
}

/** "Sync now": queues a run at once (a second click within seconds is the same run). */
export async function runIssueSyncNow(db: Database, userId: string, orgId: string, syncId: string, now = new Date()) {
  await requirePermission(db, userId, orgId, "manage_connectors");
  const current = await syncOf(db, orgId, syncId);
  if (!current.active) throw new ValidationError("Turn the sync on first", "issue_sync.inactive");
  await enqueueRun(db, current, `now:${Math.floor(now.getTime() / 10_000)}`);
  return viewOf(db, current);
}

const enqueueRun = (db: Parameters<typeof enqueue>[0], sync: Pick<SyncRow, "id" | "orgId">, key = "first") =>
  enqueue(db, {
    orgId: sync.orgId,
    kind: ISSUE_SYNC_JOB,
    payload: { syncId: sync.id },
    dedupeKey: `${ISSUE_SYNC_JOB}:${sync.id}:${key}`,
    maxAttempts: 1,
  });

/**
 * The worker's tick: a run of every active sync of an open workspace, once per sync and 5-minute window (the window in
 * its dedupe key). One attempt each: the next window is the retry.
 */
export async function enqueueIssueSyncs(db: Database, now = new Date()): Promise<number> {
  const due = await db
    .select({ id: issueSyncs.id, orgId: issueSyncs.orgId })
    .from(issueSyncs)
    .innerJoin(organizations, eq(organizations.id, issueSyncs.orgId))
    .where(and(eq(issueSyncs.active, true), not(closedOrg)));
  const window = Math.floor(now.getTime() / ISSUE_SYNC_EVERY_MS);
  for (const sync of due) await enqueueRun(db, sync, String(window));
  return due.length;
}

// ── A run (ADR 0315 §3, §5) ──────────────────────────────────────────────────

export interface IssueSyncResult {
  created: number;
  updated: number;
  unchanged: number;
  /** Work items that could not be written (the first one's reason is the sync's `last_error`). */
  failed: number;
}

/** Why a run failed, in words a person reads on the board. */
class SyncFailure extends Error {}

/** A WIQL string literal. */
const quoted = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** A state's category in its type's workflow, and the task's stage for it (ADR 0315 §3). */
const STAGE_OF_CATEGORY: Record<string, IssueStatus> = {
  Proposed: "todo",
  InProgress: "in_progress",
  Resolved: "in_review",
  Completed: "done",
  Removed: "canceled",
};

const PRIORITY_OF: Record<number, IssuePriority> = { 1: "high", 2: "normal", 3: "low", 4: "low" };

type Categories = Map<string, Map<string, string>>;

/** Each type's states and their categories, read once a run. */
async function readCategories(
  http: typeof fetch,
  secret: ConnectionSecret,
  base: string,
  types: string[],
): Promise<Categories> {
  const out: Categories = new Map();
  for (const type of types) {
    const data = record(
      await ado(http, secret, `${base}/_apis/wit/workitemtypes/${seg(type)}/states?${AZURE_DEVOPS_API}`),
    );
    const states = new Map<string, string>();
    for (const raw of list(data.value)) {
      const s = record(raw);
      if (typeof s.name === "string" && typeof s.category === "string") states.set(s.name.toLowerCase(), s.category);
    }
    out.set(type.toLowerCase(), states);
  }
  return out;
}

/** The default team's current sprint and the next one, by their paths. */
async function currentAndNext(http: typeof fetch, secret: ConnectionSecret, base: string) {
  const data = record(await ado(http, secret, `${base}/_apis/work/teamsettings/iterations?${AZURE_DEVOPS_API}`));
  const iterations = list(data.value).map((raw) => {
    const it = record(raw);
    const at = record(it.attributes);
    return {
      path: typeof it.path === "string" ? it.path : "",
      start: typeof at.startDate === "string" ? Date.parse(at.startDate) : Number.POSITIVE_INFINITY,
      timeFrame: typeof at.timeFrame === "string" ? at.timeFrame.toLowerCase() : "",
    };
  });
  const current = iterations.filter((i) => i.path && i.timeFrame === "current");
  const next = iterations.filter((i) => i.path && i.timeFrame === "future").sort((a, b) => a.start - b.start)[0];
  return [...current, ...(next ? [next] : [])].map((i) => i.path);
}

interface WorkItem {
  id: number;
  rev: number;
  fields: Record<string, unknown>;
}

const numberOf = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const textField = (v: unknown) => (typeof v === "string" ? v : "");

/** Its task's description: the description, the repro steps, then the acceptance criteria under a heading. */
function descriptionOf(f: Record<string, unknown>) {
  const criteria = textOf(f["Microsoft.VSTS.Common.AcceptanceCriteria"]);
  return [
    textOf(f["System.Description"]),
    textOf(f["Microsoft.VSTS.TCM.ReproSteps"]),
    criteria ? `## Acceptance criteria\n\n${criteria}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** A target or due date, as the day it names. */
function dueDateOf(f: Record<string, unknown>) {
  const at = textField(f["Microsoft.VSTS.Scheduling.DueDate"]) || textField(f["Microsoft.VSTS.Scheduling.TargetDate"]);
  return /^\d{4}-\d{2}-\d{2}/.test(at) ? at.slice(0, 10) : null;
}

/** Assigned To: its name, and its address when it is one. */
function assignedOf(v: unknown): { name: string | null; email: string | null } {
  // Older answers say it as "Name <email>".
  if (typeof v === "string") {
    const email = /<([^<>\s]+@[^<>\s]+)>\s*$/.exec(v)?.[1] ?? null;
    const name = v.replace(/\s*<[^<>]*>\s*$/, "").trim();
    return { name: name || email, email: email?.toLowerCase() ?? null };
  }
  const p = record(v);
  const unique = textField(p.uniqueName).trim();
  const name = textField(p.displayName).trim() || unique;
  return { name: name || null, email: unique.includes("@") ? unique.toLowerCase() : null };
}

/** The members whose email is one of these addresses. */
async function membersByEmail(db: Database, orgId: string, emails: string[]) {
  if (emails.length === 0) return new Map<string, string>();
  const rows = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .innerJoin(organizationMembers, eq(organizationMembers.userId, users.id))
    .where(and(eq(organizationMembers.orgId, orgId), inArray(sql`lower(${users.email})`, emails)));
  return new Map(rows.map((r) => [r.email.toLowerCase(), r.id]));
}

/** Parents before their children, so a child finds its parent's task written in the same run. */
function parentsFirst(items: WorkItem[]) {
  const byId = new Map(items.map((w) => [w.id, w]));
  const seen = new Set<number>();
  const out: WorkItem[] = [];
  const visit = (w: WorkItem, depth: number) => {
    if (seen.has(w.id)) return;
    seen.add(w.id);
    const parent = byId.get(numberOf(w.fields["System.Parent"]) ?? 0);
    if (parent && depth < 50) visit(parent, depth + 1);
    out.push(w);
  };
  for (const w of items) visit(w, 0);
  return out;
}

/** A failure the board explains in its own words (Azure DevOps' refusal, the sync's setup), not a bug. */
const expected = (error: unknown) =>
  error instanceof NativeError || error instanceof SyncFailure || error instanceof ValidationError;

const failureText = (error: unknown) =>
  expected(error) ? (error as Error).message : "The sync failed unexpectedly. It tries again in 5 minutes.";

/**
 * One run of a sync: reads its scope's work items and writes what changed, then says when it last synced or why it
 * failed. A refused token also marks the connection to reconnect, as every tool call does. Null: no such active sync,
 * or the run failed (its `last_error`).
 */
export async function runIssueSync(
  deps: IssueSyncDeps,
  orgId: string,
  syncId: string,
): Promise<IssueSyncResult | null> {
  const { db } = deps;
  if (!UUID.test(syncId)) return null;
  // A workspace closed since the run was queued (suspended, or past its deletion date) is not written to.
  const [sync] = await db
    .select({ sync: issueSyncs })
    .from(issueSyncs)
    .innerJoin(organizations, eq(organizations.id, issueSyncs.orgId))
    .where(and(eq(issueSyncs.orgId, orgId), eq(issueSyncs.id, syncId), not(closedOrg)))
    .then((rows) => rows.map((r) => r.sync));
  if (!sync?.active) return null;
  const [connection] = await db
    .select()
    .from(connectorConnections)
    .where(eq(connectorConnections.id, sync.connectionId));
  let result: IssueSyncResult | null = null;
  let lastError: string | null = null;
  try {
    const { firstFailure, ...counts } = await pull(deps, sync, connection);
    result = counts;
    if (counts.failed > 0) lastError = `${counts.failed} work items could not be written: ${firstFailure}`;
  } catch (error) {
    lastError = failureText(error);
    if (!expected(error)) deps.log?.warn("issue sync failed", { orgId, syncId: sync.id, error: String(error) });
    if (error instanceof NativeError && error.code === "connector.needs_reconnect" && connection) {
      await markToReconnect(db, connection, error.message);
    }
  }
  await db
    .update(issueSyncs)
    .set({
      lastError: lastError?.slice(0, 500) ?? null,
      ...(result ? { lastSyncedAt: deps.connectors.now?.() ?? new Date() } : {}),
    })
    .where(eq(issueSyncs.id, sync.id));
  await publishListChanged(deps.pubsub, orgId, "issue_syncs");
  return result;
}

async function pull(deps: IssueSyncDeps, sync: SyncRow, connection: ConnectionRow | undefined) {
  if (!connection || connection.revokedAt || connection.connector !== CONNECTOR) {
    throw new SyncFailure("Its Azure DevOps connection was removed: choose another one for this sync.");
  }
  if (connection.status === "needs_reconnect") {
    throw new SyncFailure(
      "Its Azure DevOps connection needs reconnecting: someone who manages connectors reconnects it.",
    );
  }
  const org = azureDevOpsOrgOf(connection.serverUrl);
  if (!org) {
    throw new NativeError(
      "connector.needs_reconnect",
      "This Azure DevOps connection names no organization: reconnect it with the organization's name.",
    );
  }
  const secret = await connectionSecret({ ...deps.connectors, db: deps.db }, connection);
  if (!secret) throw new NativeError("connector.needs_reconnect", `${connection.label} has no sign-in: reconnect it.`);
  const http = deps.connectors.http ?? fetch;
  const base = `${azureDevOpsOrgUrl(org)}/${seg(sync.adoProject)}`;
  const categories = await readCategories(http, secret, base, sync.types);

  const where = [
    "[System.TeamProject] = @project",
    `[System.WorkItemType] IN (${sync.types.map(quoted).join(", ")})`,
    ...(sync.areaPath ? [`[System.AreaPath] UNDER ${quoted(sync.areaPath)}`] : []),
  ];
  if (sync.iterations === "all_open") {
    const closed = new Set<string>();
    for (const states of categories.values()) {
      for (const [name, category] of states) if (category === "Completed" || category === "Removed") closed.add(name);
    }
    if (closed.size > 0) where.push(`[System.State] NOT IN (${[...closed].map(quoted).join(", ")})`);
  } else {
    const sprints = await currentAndNext(http, secret, base);
    if (sprints.length === 0) {
      throw new SyncFailure("The project's default team has no current sprint in Azure DevOps.");
    }
    where.push(`[System.IterationPath] IN (${sprints.map(quoted).join(", ")})`);
  }
  const query = `SELECT [System.Id] FROM WorkItems WHERE ${where.join(" AND ")} ORDER BY [System.ChangedDate] DESC`;
  const found = record(
    await ado(http, secret, `${base}/_apis/wit/wiql?$top=${ISSUE_SYNC_MAX_ITEMS}&${AZURE_DEVOPS_API}`, {
      method: "POST",
      body: { query },
    }),
  );
  const inScope = [
    ...new Set(list(found.workItems).flatMap((w) => (Number(record(w).id) > 0 ? [Number(record(w).id)] : []))),
  ].slice(0, ISSUE_SYNC_MAX_ITEMS);
  // The sync's tasks still open are read too, in scope or not: a work item closed there leaves a query of open items
  // or of the sprints now running, and its task must still reach done.
  const orgKey = org.toLowerCase();
  const open = await deps.db
    .select({ externalId: issues.externalId })
    .from(issues)
    .where(
      and(
        eq(issues.orgId, sync.orgId),
        eq(issues.externalSyncId, sync.id),
        eq(issues.externalKind, KIND),
        notInArray(issues.status, ["done", "canceled"]),
      ),
    )
    .limit(ISSUE_SYNC_MAX_ITEMS);
  const tracked = open.flatMap((r) => {
    const [key, id] = (r.externalId ?? "").split(":");
    const n = Number(id);
    return key === orgKey && n > 0 ? [n] : [];
  });
  const ids = [...new Set([...inScope, ...tracked])];

  const items: WorkItem[] = [];
  for (let i = 0; i < ids.length; i += BATCH) {
    const batch = record(
      await ado(http, secret, `${base}/_apis/wit/workitemsbatch?${AZURE_DEVOPS_API}`, {
        method: "POST",
        body: { ids: ids.slice(i, i + BATCH), errorPolicy: "Omit" },
      }),
    );
    for (const raw of list(batch.value)) {
      const w = record(raw);
      const fields = record(w.fields);
      const id = Number(w.id);
      if (!(id > 0)) continue;
      items.push({ id, rev: numberOf(fields["System.Rev"]) ?? numberOf(w.rev) ?? 0, fields });
    }
  }
  return writeItems(deps, sync, orgKey, org, categories, items);
}

async function writeItems(
  deps: IssueSyncDeps,
  sync: SyncRow,
  orgKey: string,
  org: string,
  categories: Categories,
  items: WorkItem[],
): Promise<IssueSyncResult & { firstFailure: string }> {
  const { db } = deps;
  const result = { created: 0, updated: 0, unchanged: 0, failed: 0, firstFailure: "" };
  const externalIdOf = (id: number) => `${orgKey}:${id}`;
  const parentIds = items.flatMap((w) => {
    const p = numberOf(w.fields["System.Parent"]);
    return p ? [p] : [];
  });
  const wanted = [...new Set([...items.map((w) => w.id), ...parentIds])].map(externalIdOf);
  const known = new Map<string, typeof issues.$inferSelect>();
  for (let i = 0; i < wanted.length; i += 500) {
    const rows = await db
      .select()
      .from(issues)
      .where(
        and(
          eq(issues.orgId, sync.orgId),
          eq(issues.externalKind, KIND),
          inArray(issues.externalId, wanted.slice(i, i + 500)),
        ),
      );
    for (const r of rows) if (r.externalId) known.set(r.externalId, r);
  }
  const members = await membersByEmail(db, sync.orgId, [
    ...new Set(items.flatMap((w) => assignedOf(w.fields["System.AssignedTo"]).email ?? [])),
  ]);
  const actor: IssueActor = { type: "sync", syncId: sync.id };

  for (const w of parentsFirst(items)) {
    const f = w.fields;
    const externalId = externalIdOf(w.id);
    const task = known.get(externalId);
    const parentAdo = numberOf(f["System.Parent"]);
    const parentTask = parentAdo ? known.get(externalIdOf(parentAdo)) : undefined;
    const parentIssueId = parentTask?.externalSyncId === sync.id ? parentTask.id : null;
    // Unchanged there: left as it is, whichever sync writes it. One no sync writes any more (its sync was removed) is
    // taken up by this one, and one whose parent was mirrored only since (its own rev unchanged) gets its parent.
    if (
      task &&
      task.externalRev === w.rev &&
      task.externalSyncId !== null &&
      (parentIssueId === null || task.parentIssueId === parentIssueId)
    ) {
      result.unchanged++;
      continue;
    }
    try {
      const type = textField(f["System.WorkItemType"]);
      const state = textField(f["System.State"]);
      const category = categories.get(type.toLowerCase())?.get(state.toLowerCase());
      const status = category ? STAGE_OF_CATEGORY[category] : undefined;
      const assigned = assignedOf(f["System.AssignedTo"]);
      const project = textField(f["System.TeamProject"]) || sync.adoProject;
      const fields = {
        title: textField(f["System.Title"]).trim().slice(0, 300) || `Work item ${w.id}`,
        description: descriptionOf(f),
        priority: PRIORITY_OF[numberOf(f["Microsoft.VSTS.Common.Priority"]) ?? 2] ?? "normal",
        labels: cleanLabels([type, ...tagsOf(f["System.Tags"])]) ?? [],
        dueDate: dueDateOf(f),
        parentIssueId,
      };
      const external: IssueMirror = {
        kind: KIND,
        id: externalId,
        url: linkOf(org, project, w.id),
        rev: w.rev,
        state,
        syncId: sync.id,
      };
      const source: IssueSource = { type: "sync", syncId: sync.id, kind: KIND, assignedTo: assigned.name };
      const memberId = assigned.email ? members.get(assigned.email) : undefined;
      const person = memberId ? await assignable(db, sync.orgId, memberId) : null;
      if (!task) {
        const made = await createMirror(deps, actor, sync, {
          ...fields,
          ...(status ? { status } : {}),
          source,
          external,
          person,
        });
        if (made) {
          known.set(externalId, made);
          result.created++;
        } else result.unchanged++;
        continue;
      }
      const had = await assigneesOfIssue(db, task.id);
      const keep = had.filter((a) => a.type === "agent");
      const next: WorkActor[] = [
        ...(person && (await canSee(db, { type: "person", userId: person }, sync.orgId, task))
          ? [{ type: "person" as const, id: person }]
          : []),
        ...keep,
      ];
      const labelsChanged =
        fields.labels.length !== task.labels.length || fields.labels.some((l, k) => l !== task.labels[k]);
      await updateIssue(deps, actor, sync.orgId, task.id, {
        ...(fields.title !== task.title ? { title: fields.title } : {}),
        ...(fields.description !== task.description ? { description: fields.description } : {}),
        ...(status && status !== task.status ? { status } : {}),
        ...(fields.priority !== task.priority ? { priority: fields.priority } : {}),
        ...(labelsChanged ? { labels: fields.labels } : {}),
        ...(fields.dueDate !== task.dueDate ? { dueDate: fields.dueDate } : {}),
        ...(sameAssignees(next, had) ? {} : { assignees: next }),
        ...(fields.parentIssueId !== task.parentIssueId ? { parentIssueId: fields.parentIssueId } : {}),
        mirror: { external, source },
      });
      known.set(externalId, { ...task, externalSyncId: sync.id, externalRev: w.rev });
      result.updated++;
    } catch (error) {
      result.failed++;
      result.firstFailure ||= failureText(error);
      if (!expected(error)) {
        deps.log?.warn("issue sync item failed", {
          orgId: sync.orgId,
          syncId: sync.id,
          workItem: w.id,
          error: String(error),
        });
      }
    }
  }
  return result;
}

/** A member who may be put on a task: not blocked (`getMembership` reads a blocked account as no member). */
async function assignable(db: Database, orgId: string, userId: string) {
  return (await getMembership(db, userId, orgId)) ? userId : null;
}

/**
 * A new task for a work item, in the sync's project and seen by its channel's people. Its assignee goes on it when
 * they see it; a twin made at the same moment by another run of the sync (the unique index) is that run's.
 */
async function createMirror(
  deps: IssueSyncDeps,
  actor: IssueActor,
  sync: SyncRow,
  input: {
    title: string;
    description: string;
    priority: IssuePriority;
    labels: string[];
    dueDate: string | null;
    parentIssueId: string | null;
    status?: IssueStatus;
    source: IssueSource;
    external: IssueMirror;
    person: string | null;
  },
) {
  const { person, ...rest } = input;
  const scope = { channelId: sync.channelId, restricted: false, audienceUserIds: [] };
  const sees = person ? await canSee(deps.db, { type: "person", userId: person }, sync.orgId, scope) : false;
  const make = (assignees: WorkActor[]) =>
    createIssue(deps, actor, sync.orgId, {
      ...rest,
      projectId: sync.projectId,
      channelId: sync.channelId,
      assignees,
    });
  try {
    try {
      await make(person && sees ? [{ type: "person", id: person }] : []);
    } catch (error) {
      // Who sees a step follows its parent's: someone the sync's channel takes in may not see it.
      if (!(error instanceof ValidationError && error.code === "issue.assignee_outside")) throw error;
      await make([]);
    }
  } catch (error) {
    if (isUniqueViolation(error)) return null;
    throw error;
  }
  const [row] = await deps.db
    .select()
    .from(issues)
    .where(and(eq(issues.orgId, sync.orgId), eq(issues.externalKind, KIND), eq(issues.externalId, input.external.id)));
  return row ?? null;
}
