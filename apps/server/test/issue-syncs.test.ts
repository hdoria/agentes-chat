import { afterEach, expect, test } from "bun:test";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp, type TestServer } from "./harness";

let t: TestServer | undefined;
afterEach(() => t?.close());

/** Azure DevOps with one story in the current sprint. */
const ado = (async (url: string | URL | Request) => {
  const path = decodeURIComponent(new URL(String(url)).pathname);
  if (path === "/acme-org/_apis/connectionData")
    return Response.json({ authenticatedUser: { id: "u-1", providerDisplayName: "Robô" } });
  if (path.endsWith("/states")) return Response.json({ value: [{ name: "Active", category: "InProgress" }] });
  if (path.endsWith("/teamsettings/iterations"))
    return Response.json({ value: [{ path: "Cards\\Sprint 5", attributes: { timeFrame: "current" } }] });
  if (path.endsWith("/wit/wiql")) return Response.json({ workItems: [{ id: 7 }] });
  if (path.endsWith("/wit/workitemsbatch"))
    return Response.json({
      value: [
        {
          id: 7,
          fields: {
            "System.WorkItemType": "User Story",
            "System.Title": "Extrato no app",
            "System.State": "Active",
            "System.TeamProject": "Cards",
            "System.Rev": 2,
          },
        },
      ],
    });
  return Response.json({ message: "no route" }, { status: 404 });
}) as typeof fetch;

test("issue syncs API: who manages connectors makes one, it runs at once and mirrors its scope; members only read", async () => {
  t = await createTestServer({ http: ado });
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId } = await seedOrg(owner);
  const api = (path: string, init?: Parameters<typeof owner>[1]) =>
    owner(`/api/app/organizations/${orgId}${path}`, init);
  const connection = (await (
    await api("/connectors", {
      json: { connector: "azure-devops", apiKey: "fixturepat0123456789", serverUrl: "acme-org" },
    })
  ).json()) as { id: string };
  const project = (await (await api("/issue-projects", { json: { name: "Cartões" } })).json()) as { id: string };

  const made = await api("/issue-syncs", {
    json: { projectId: project.id, connectionId: connection.id, adoProject: "Cards" },
  });
  expect(made.status).toBe(201);
  const sync = (await made.json()) as { id: string };
  expect(sync).toMatchObject({
    project: { id: project.id, name: "Cartões" },
    connection: { id: connection.id, status: "active" },
    adoProject: "Cards",
    areaPath: null,
    iterations: "current_next",
    types: ["User Story", "Bug"],
    active: true,
    lastSyncedAt: null,
  });
  await t.drain();

  const { issues: tasks } = (await (await api(`/issues?projectId=${project.id}`)).json()) as {
    issues: { title: string; status: string; createdBy: unknown; external: unknown }[];
  };
  expect(tasks).toMatchObject([
    {
      title: "Extrato no app",
      status: "in_progress",
      createdBy: { type: "sync", id: sync.id, label: "Azure DevOps" },
      external: { kind: "azure_devops", id: "acme-org:7", number: "7", state: "Active", syncId: sync.id },
    },
  ]);

  const member = await joinByInvitation(t, owner, orgId, "ana@example.com");
  const asMember = (path: string, init?: Parameters<typeof member>[1]) =>
    member(`/api/app/organizations/${orgId}${path}`, init);
  const listed = (await (await asMember("/issue-syncs")).json()) as { syncs: { lastSyncedAt: string | null }[] };
  expect(listed.syncs).toHaveLength(1);
  expect(listed.syncs[0]?.lastSyncedAt).not.toBeNull();
  expect((await asMember(`/issue-syncs/${sync.id}/run`, { json: {} })).status).toBe(403);
  expect((await asMember(`/issue-syncs/${sync.id}`, { method: "DELETE" })).status).toBe(403);

  expect((await api(`/issue-syncs/${sync.id}/run`, { json: {} })).status).toBe(202);
  const off = await api(`/issue-syncs/${sync.id}`, { method: "PATCH", json: { active: false } });
  expect(await off.json()).toMatchObject({ active: false });
  expect((await api(`/issue-syncs/${sync.id}/run`, { json: {} })).status).toBe(400);
  expect((await api(`/issue-syncs/${sync.id}`, { method: "DELETE" })).status).toBe(204);
  expect(((await (await api("/issue-syncs")).json()) as { syncs: unknown[] }).syncs).toEqual([]);
});
