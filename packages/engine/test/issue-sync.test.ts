import { afterEach, expect, test } from "bun:test";
import { and, eq, like, schema } from "@agenteschat/db";
import {
  type ConnectorDeps,
  createApiKeyConnection,
  createChannel,
  createIssueColumn,
  createIssueProject,
  createIssueSync,
  deleteIssueSync,
  enqueueIssueSyncs,
  ISSUE_SYNC_EVERY_MS,
  ISSUE_SYNC_JOB,
  listIssueActivity,
  listIssueSyncs,
  listIssues,
  runIssueSync,
  runIssueSyncNow,
  updateIssue,
  updateIssueProject,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
  f = undefined as unknown as Fixture;
});

const PAT = "fixturepat0123456789abcdefghijklmnopqrstuvwxyz";

const STATES = [
  { name: "New", category: "Proposed" },
  { name: "Active", category: "InProgress" },
  { name: "Resolved", category: "Resolved" },
  { name: "Closed", category: "Completed" },
  { name: "Removed", category: "Removed" },
];

interface Item {
  id: number;
  fields: Record<string, unknown>;
}

/** Azure DevOps in memory: its work items, which of them the scope's query finds, and every call it got. */
function fakeAdo() {
  const items = new Map<number, Item>();
  const state = { inScope: [] as number[], refuse: false, queries: [] as string[], calls: [] as string[] };
  const http = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    const path = decodeURIComponent(u.pathname);
    state.calls.push(`${init?.method ?? "GET"} ${path}`);
    if (state.refuse) return new Response("", { status: 401 });
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    if (path === "/acme-org/_apis/connectionData")
      return Response.json({ authenticatedUser: { id: "u-1", providerDisplayName: "Robô" } });
    if (/^\/acme-org\/Cards Team\/_apis\/wit\/workitemtypes\/(User Story|Bug)\/states$/.test(path))
      return Response.json({ count: STATES.length, value: STATES });
    if (path === "/acme-org/Cards Team/_apis/work/teamsettings/iterations")
      return Response.json({
        value: [
          { path: "Cards Team\\Sprint 4", attributes: { timeFrame: "past", startDate: "2026-11-01T00:00:00Z" } },
          { path: "Cards Team\\Sprint 5", attributes: { timeFrame: "current", startDate: "2026-12-08T00:00:00Z" } },
          { path: "Cards Team\\Sprint 7", attributes: { timeFrame: "future", startDate: "2027-01-05T00:00:00Z" } },
          { path: "Cards Team\\Sprint 6", attributes: { timeFrame: "future", startDate: "2026-12-22T00:00:00Z" } },
        ],
      });
    if (path === "/acme-org/Cards Team/_apis/wit/wiql") {
      state.queries.push(String(body.query));
      return Response.json({ workItems: state.inScope.map((id) => ({ id })) });
    }
    if (path === "/acme-org/Cards Team/_apis/wit/workitemsbatch") {
      const ids = (body.ids as number[]) ?? [];
      return Response.json({ value: ids.flatMap((id) => (items.has(id) ? [items.get(id)] : [])) });
    }
    return Response.json({ message: `No route ${path}` }, { status: 404 });
  }) as typeof fetch;
  const put = (id: number, fields: Record<string, unknown>) =>
    items.set(id, { id, fields: { "System.Id": id, ...fields } });
  const change = (id: number, fields: Record<string, unknown>) => {
    const was = items.get(id);
    if (!was) throw new Error(`no work item ${id}`);
    put(id, { ...was.fields, ...fields, "System.Rev": Number(was.fields["System.Rev"]) + 1 });
  };
  return { http, items, state, put, change };
}

function connectorDeps(http: typeof fetch): ConnectorDeps {
  return {
    db: f.db,
    keyWrappers: [f.keyWrapper],
    publicUrl: "https://chat.example.com",
    http,
    resolveHost: async () => ["93.184.216.34"],
  };
}

/** A workspace with Ana (whose email Azure DevOps knows), Bob, a private channel of the owner and Ana's, a project. */
async function world() {
  const ado = fakeAdo();
  f = await setup();
  const ana = await addMember(f.db, f.org.id, "member", "ana");
  const bob = await addMember(f.db, f.org.id, "member", "bob");
  const connection = await createApiKeyConnection(connectorDeps(ado.http), f.owner.id, f.org.id, {
    connector: "azure-devops",
    apiKey: PAT,
    serverUrl: "acme-org",
  });
  const project = await createIssueProject({ db: f.db }, f.owner.id, f.org.id, { name: "Cartões" });
  const room = await createChannel(f.db, f.owner.id, f.org.id, {
    name: "cartoes",
    visibility: "private",
    members: [{ userId: ana.id }],
  });
  ado.put(90, {
    "System.WorkItemType": "User Story",
    "System.Title": "Carteira digital",
    "System.State": "New",
    "System.TeamProject": "Cards Team",
    "System.Rev": 3,
    "System.AssignedTo": { displayName: "Zé de Fora", uniqueName: "ze@outside.example.com" },
    "Microsoft.VSTS.Common.Priority": 3,
    "Microsoft.VSTS.Common.AcceptanceCriteria": "<ul><li>Mostra o saldo</li></ul>",
    "Microsoft.VSTS.Scheduling.TargetDate": "2026-12-20T03:00:00Z",
  });
  ado.put(101, {
    "System.WorkItemType": "Bug",
    "System.Title": "Login cai no iOS",
    "System.State": "Active",
    "System.TeamProject": "Cards Team",
    "System.Rev": 7,
    "System.Parent": 90,
    "System.Tags": "iOS; Firebase",
    "System.AssignedTo": { displayName: "Ana Souza", uniqueName: ana.email.toUpperCase() },
    "Microsoft.VSTS.Common.Priority": 1,
    "System.Description": "<div>O app <b>fecha</b> ao entrar.</div>",
    "Microsoft.VSTS.TCM.ReproSteps": "<ol><li>Abrir</li><li>Entrar</li></ol>",
  });
  // The child first: the run writes its parent before it.
  ado.state.inScope = [101, 90];
  const sync = await createIssueSync(f.db, f.owner.id, f.org.id, {
    projectId: project.id,
    connectionId: connection.id,
    adoProject: "Cards Team",
    areaPath: "Cards Team\\Mobile",
    channelId: room.id,
  });
  const deps = { db: f.db, pubsub: f.pubsub, connectors: connectorDeps(ado.http) };
  const run = () => runIssueSync(deps, f.org.id, sync.id);
  return { ado, ana, bob, connection, project, room, sync, run };
}

const mirrored = async () =>
  f.db
    .select()
    .from(schema.issues)
    .where(and(eq(schema.issues.orgId, f.org.id), eq(schema.issues.externalKind, "azure_devops")));
const byNumber = async (n: number) => (await mirrored()).find((i) => i.externalId === `acme-org:${n}`);
const owner = () => ({ type: "person" as const, userId: f.owner.id });
const eventsOf = async (issueId: string) =>
  (await listIssueActivity(f.db, owner(), f.org.id, issueId)).map((a) => a.event);

test("a first run mirrors the scope's work items as the project's tasks, by the sync and seen by its channel", async () => {
  const w = await world();
  expect(await w.run()).toEqual({ created: 2, updated: 0, unchanged: 0, failed: 0 });

  const [query] = w.ado.state.queries;
  expect(query).toContain("[System.WorkItemType] IN ('User Story', 'Bug')");
  expect(query).toContain("[System.AreaPath] UNDER 'Cards Team\\Mobile'");
  // The team's current sprint and the next one by date, not by the order Azure DevOps lists them.
  expect(query).toContain("[System.IterationPath] IN ('Cards Team\\Sprint 5', 'Cards Team\\Sprint 6')");

  const bug = await byNumber(101);
  const story = await byNumber(90);
  expect(bug).toMatchObject({
    title: "Login cai no iOS",
    status: "in_progress",
    priority: "high",
    labels: ["bug", "ios", "firebase"],
    projectId: w.project.id,
    channelId: w.room.id,
    parentIssueId: story?.id,
    externalUrl: "https://dev.azure.com/acme-org/Cards%20Team/_workitems/edit/101",
    externalRev: 7,
    externalState: "Active",
    externalSyncId: w.sync.id,
    createdByType: "sync",
    createdById: w.sync.id,
    source: { type: "sync", syncId: w.sync.id, kind: "azure_devops", assignedTo: "Ana Souza" },
  });
  expect(bug?.description).toContain("O app fecha ao entrar.");
  expect(bug?.description).toContain("Abrir");
  expect(story).toMatchObject({
    status: "todo",
    priority: "low",
    labels: ["user story"],
    dueDate: "2026-12-20",
    parentIssueId: null,
    source: { assignedTo: "Zé de Fora" },
  });
  expect(story?.description).toBe("## Acceptance criteria\n\n- Mostra o saldo");

  // Ana is a member by her email; Zé is nobody here, so his task has no one and keeps his name.
  const [view] = (await listIssues(f.db, owner(), f.org.id, { q: "Login" })).filter((i) => i.external);
  expect(view?.assignees).toEqual([{ type: "person", id: w.ana.id }]);
  expect(view?.createdBy).toEqual({ type: "sync", id: w.sync.id, label: "Azure DevOps" });
  expect(view?.external).toMatchObject({ kind: "azure_devops", number: "101", state: "Active", syncId: w.sync.id });
  expect(view?.external?.syncedAt).not.toBeNull();
  const activity = await listIssueActivity(f.db, owner(), f.org.id, bug?.id ?? "");
  expect(activity[0]?.author).toEqual({ type: "sync", id: w.sync.id, label: "Azure DevOps" });

  // The channel's people see them; Bob, outside it, doesn't.
  const seenBy = async (userId: string) =>
    (await listIssues(f.db, { type: "person", userId }, f.org.id)).filter((i) => i.external).length;
  expect(await seenBy(w.ana.id)).toBe(2);
  expect(await seenBy(w.bob.id)).toBe(0);

  // Ana hears she was put on it; no agent started.
  const told = await f.db
    .select()
    .from(schema.notifications)
    .where(and(eq(schema.notifications.userId, w.ana.id), eq(schema.notifications.kind, "issue_assigned")));
  expect(told).toHaveLength(1);
  expect(await f.db.select().from(schema.agentRuns).where(eq(schema.agentRuns.orgId, f.org.id))).toEqual([]);

  const [listed] = await listIssueSyncs(f.db, w.bob.id, f.org.id);
  expect(listed).toMatchObject({ lastError: null, connection: { status: "active" }, iterations: "current_next" });
  expect(listed?.lastSyncedAt).not.toBeNull();
});

test("a work item whose revision didn't change writes nothing; a changed one updates only what changed", async () => {
  const w = await world();
  await w.run();
  const before = await mirrored();
  expect(await w.run()).toEqual({ created: 0, updated: 0, unchanged: 2, failed: 0 });
  expect(await mirrored()).toEqual(before);

  // A column chosen by hand within the story's stage stays while its title changes there.
  const columns = await createIssueColumn({ db: f.db }, f.owner.id, f.org.id, {
    name: "Pronto pra dev",
    stage: "todo",
  });
  const ready = columns.find((c) => c.name === "Pronto pra dev");
  const story = await byNumber(90);
  await updateIssue({ db: f.db }, owner(), f.org.id, story?.id ?? "", { columnId: ready?.id });
  w.ado.change(90, { "System.Title": "Carteira digital no menu" });
  // The bug moves to review: on top of that stage's first column.
  w.ado.change(101, { "System.State": "Resolved" });
  expect(await w.run()).toEqual({ created: 0, updated: 2, unchanged: 0, failed: 0 });

  const movedStory = await byNumber(90);
  expect(movedStory).toMatchObject({ title: "Carteira digital no menu", columnId: ready?.id, externalRev: 4 });
  expect((await eventsOf(movedStory?.id ?? "")).slice(-1)).toEqual(["renamed"]);
  const bug = await byNumber(101);
  expect(bug).toMatchObject({ status: "in_review", columnId: null, externalState: "Resolved", externalRev: 8 });
  expect((await eventsOf(bug?.id ?? "")).filter((e) => e !== "created")).toEqual(["status_changed"]);
});

test("a work item closed after leaving the scope still reaches done, and then leaves the sync's reads", async () => {
  const w = await world();
  await w.run();
  // Its sprint ended: the query no longer finds it, but its task is still open, so the run reads it.
  w.ado.state.inScope = [90];
  w.ado.change(101, { "System.State": "Closed" });
  expect(await w.run()).toEqual({ created: 0, updated: 1, unchanged: 1, failed: 0 });
  expect((await byNumber(101))?.status).toBe("done");
  // Done: no longer read unless the query finds it again.
  w.ado.state.calls.length = 0;
  expect(await w.run()).toEqual({ created: 0, updated: 0, unchanged: 1, failed: 0 });
});

test("a parent mirrored after its child gets linked though the child's revision didn't change", async () => {
  const w = await world();
  w.ado.state.inScope = [101];
  await w.run();
  expect((await byNumber(101))?.parentIssueId).toBeNull();
  w.ado.state.inScope = [101, 90];
  expect(await w.run()).toEqual({ created: 1, updated: 1, unchanged: 0, failed: 0 });
  expect((await byNumber(101))?.parentIssueId).toBe((await byNumber(90))?.id ?? "missing");
});

test("every open work item: those in a Completed or Removed state are left out by the query", async () => {
  const w = await world();
  await f.db.update(schema.issueSyncs).set({ iterations: "all_open" }).where(eq(schema.issueSyncs.id, w.sync.id));
  await w.run();
  const [query] = w.ado.state.queries;
  expect(query).toContain("[System.State] NOT IN ('closed', 'removed')");
  expect(query).not.toContain("IterationPath");
});

test("a refused token puts the sync in error and the connection to reconnect; reconnecting carries the sync", async () => {
  const w = await world();
  w.ado.state.refuse = true;
  expect(await w.run()).toBeNull();
  const [failed] = await listIssueSyncs(f.db, f.owner.id, f.org.id);
  expect(failed?.lastError).toContain("refused the token");
  expect(failed?.lastSyncedAt).toBeNull();
  const [marked] = await f.db
    .select()
    .from(schema.connectorConnections)
    .where(eq(schema.connectorConnections.id, w.connection.id));
  expect(marked?.status).toBe("needs_reconnect");
  // While it waits for a person, a run says so without calling Azure DevOps.
  const calls = w.ado.state.calls.length;
  await w.run();
  expect(w.ado.state.calls.length).toBe(calls);

  w.ado.state.refuse = false;
  const again = await createApiKeyConnection(connectorDeps(w.ado.http), f.owner.id, f.org.id, {
    connector: "azure-devops",
    apiKey: PAT,
    serverUrl: "acme-org",
    connectionId: w.connection.id,
  });
  expect(again.id).not.toBe(w.connection.id);
  const [carried] = await listIssueSyncs(f.db, f.owner.id, f.org.id);
  expect(carried?.connection.id).toBe(again.id);
  expect(await w.run()).toMatchObject({ created: 2 });
  const [fine] = await listIssueSyncs(f.db, f.owner.id, f.org.id);
  expect(fine?.lastError).toBeNull();
});

test("only who manages connectors makes, runs or removes a sync, of a live project and the team's connection", async () => {
  const w = await world();
  const input = { projectId: w.project.id, connectionId: w.connection.id, adoProject: "Other" };
  await expect(createIssueSync(f.db, w.ana.id, f.org.id, input)).rejects.toThrow();
  await expect(runIssueSyncNow(f.db, w.ana.id, f.org.id, w.sync.id)).rejects.toThrow();
  await expect(deleteIssueSync(f.db, w.ana.id, f.org.id, w.sync.id)).rejects.toThrow();
  await expect(
    createIssueSync(f.db, f.owner.id, f.org.id, { ...input, adoProject: "Cards Team", areaPath: "Cards Team\\Mobile" }),
  ).rejects.toThrow("already synced");
  await expect(
    createIssueSync(f.db, f.owner.id, f.org.id, { ...input, connectionId: crypto.randomUUID() }),
  ).rejects.toThrow("Azure DevOps connections");

  // Removing it leaves its tasks as ordinary ones.
  await w.run();
  await deleteIssueSync(f.db, f.owner.id, f.org.id, w.sync.id);
  expect((await mirrored()).map((i) => i.externalSyncId)).toEqual([null, null]);

  await updateIssueProject({ db: f.db }, f.owner.id, f.org.id, w.project.id, { archived: true });
  await expect(createIssueSync(f.db, f.owner.id, f.org.id, input)).rejects.toThrow("archived");
});

test("the tick queues each active sync once per 5-minute window, one attempt each", async () => {
  const w = await world();
  const now = new Date("2026-12-17T12:01:00Z");
  expect(await enqueueIssueSyncs(f.db, now)).toBe(1);
  await enqueueIssueSyncs(f.db, new Date(now.getTime() + 60_000));
  const window = Math.floor(now.getTime() / ISSUE_SYNC_EVERY_MS);
  const jobs = await f.db
    .select()
    .from(schema.outbox)
    .where(and(eq(schema.outbox.kind, ISSUE_SYNC_JOB), like(schema.outbox.dedupeKey, `%:${window}`)));
  expect(jobs).toHaveLength(1);
  expect(jobs[0]).toMatchObject({ payload: { syncId: w.sync.id }, maxAttempts: 1 });
  await f.db.update(schema.issueSyncs).set({ active: false }).where(eq(schema.issueSyncs.id, w.sync.id));
  expect(await enqueueIssueSyncs(f.db, new Date(now.getTime() + ISSUE_SYNC_EVERY_MS))).toBe(0);
});
