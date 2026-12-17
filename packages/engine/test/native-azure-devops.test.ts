import { afterEach, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import {
  type ConnectorDeps,
  createApiKeyConnection,
  createNativeConnectorToolSource,
  openConnectionSecret,
  type ToolContext,
} from "../src";
import { azureDevOpsOrgOf } from "../src/connectors/native/azure-devops";
import { type Fixture, setup } from "./fixtures";
import { runContext } from "./mail-fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
  f = undefined as unknown as Fixture;
});

const PAT = "fixturepat0123456789abcdefghijklmnopqrstuvwxyz";
const BASIC = `Basic ${Buffer.from(`:${PAT}`).toString("base64")}`;

interface Seen {
  method: string;
  url: URL;
  auth: string | null;
  type: string | null;
  body: unknown;
}

const STORY = {
  id: 101,
  fields: {
    "System.Id": 101,
    "System.WorkItemType": "User Story",
    "System.Title": "Carteira digital no menu",
    "System.State": "Active",
    "System.AssignedTo": { displayName: "Ana Souza", uniqueName: "ana@example.com" },
    "System.TeamProject": "Cards Team",
    "System.IterationPath": "Cards Team\\Sprint 5",
    "System.AreaPath": "Cards Team\\Mobile",
    "System.Tags": "iOS; Firebase",
    "System.Parent": 90,
    "Microsoft.VSTS.Common.Priority": 2,
    "System.Description": "<div>Mostrar a carteira <b>só</b> com a flag ligada.<br>Sem flag, some.</div>",
    "Microsoft.VSTS.Common.AcceptanceCriteria": "<ul><li>Flag ligada mostra</li><li>Flag desligada esconde</li></ul>",
    "System.Rev": 7,
    "Custom.Squad": "Emissão",
  },
  relations: [
    { rel: "System.LinkTypes.Hierarchy-Reverse", url: "https://dev.azure.com/acme-org/_apis/wit/workItems/90" },
    { rel: "System.LinkTypes.Hierarchy-Forward", url: "https://dev.azure.com/acme-org/_apis/wit/workItems/102" },
    { rel: "Hyperlink", url: "https://example.com/spec", attributes: { name: "" } },
  ],
};

/** Azure DevOps's REST API, in memory: every call it got, and its answers by path. */
function fakeAdo(answer?: (seen: Seen) => Response | undefined) {
  const calls: Seen[] = [];
  const http = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    const headers = new Headers(init?.headers);
    const seen: Seen = {
      method: init?.method ?? "GET",
      url: u,
      auth: headers.get("authorization"),
      type: headers.get("content-type"),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(seen);
    const own = answer?.(seen);
    if (own) return own;
    const path = u.pathname;
    if (path === "/acme-org/_apis/projects")
      return Response.json({ count: 1, value: [{ name: "Cards Team", state: "wellFormed" }] });
    if (path === "/acme-org/_apis/connectionData")
      return Response.json({ authenticatedUser: { id: "u-1", providerDisplayName: "Robô Popcode" } });
    if (path === "/acme-org/Cards%20Team/_apis/wit/wiql")
      return Response.json({ workItems: [{ id: 101 }, { id: 103 }] });
    if (path === "/acme-org/Cards%20Team/_apis/wit/workitemsbatch")
      return Response.json({
        value: [
          STORY,
          {
            id: 103,
            fields: { "System.Title": "Bug do login", "System.TeamProject": "Cards Team", "System.State": "New" },
          },
        ],
      });
    if (path === "/acme-org/_apis/wit/workitems/101") return Response.json(STORY);
    if (path === "/acme-org/Cards%20Team/_apis/wit/workItems/101/comments" && seen.method === "GET")
      return Response.json({
        totalCount: 1,
        comments: [
          {
            text: "<p>Falta o endpoint &amp; o contrato</p>",
            createdBy: { displayName: "Bia" },
            createdDate: "2026-12-16T10:00:00Z",
          },
        ],
      });
    if (path === "/acme-org/Cards%20Team/_apis/wit/workItems/101/comments") return Response.json({ id: 55 });
    if (path === "/acme-org/Cards%20Team/_apis/wit/workitems/$Task")
      return Response.json({
        id: 200,
        fields: { "System.Title": "Nova", "System.TeamProject": "Cards Team", "System.State": "New" },
      });
    return Response.json({ message: `No route ${path}` }, { status: 404 });
  }) as typeof fetch;
  return { http, calls };
}

function deps(http: typeof fetch): ConnectorDeps {
  return {
    db: f.db,
    keyWrappers: [f.keyWrapper],
    publicUrl: "https://chat.example.com",
    http,
    resolveHost: async () => ["93.184.216.34"],
  };
}

async function world(http: typeof fetch) {
  f = await setup({
    toolSources: [{ name: "native", tools: (ctx) => createNativeConnectorToolSource(deps(http)).tools(ctx) }],
  });
  return runContext(f);
}

const connect = (http: typeof fetch, serverUrl = "https://dev.azure.com/acme-org/Cards%20Team/_boards") =>
  createApiKeyConnection(deps(http), f.owner.id, f.org.id, {
    connector: "azure-devops",
    apiKey: ` ${PAT} `,
    serverUrl,
  });

/** A read's JSON, inside the block that marks it as outside data. */
const dataOf = (content: string) => JSON.parse(content.replace(/^<external_data[^>]*>\n|\n<\/external_data>$/g, ""));

async function call(ctx: ToolContext, name: string, input: Record<string, unknown>) {
  const r = await f.tools?.invoke(ctx, { toolUseId: `tu_${Math.random()}`, name, input });
  if (r?.type !== "result") throw new Error(`expected a result, got ${r?.type}`);
  return r.output;
}

/** A write's tool as the source builds it, run without the approval the gateway asks for first. */
async function runWrite(ctx: ToolContext, http: typeof fetch, name: string, input: Record<string, unknown>) {
  const tools = await createNativeConnectorToolSource(deps(http)).tools(ctx);
  const tool = tools.find((t) => t.name === name);
  if (!tool) throw new Error(`no tool ${name}`);
  return tool.execute(input, ctx);
}

test("the organization is read from its name or any of its addresses, and nothing else", () => {
  expect(azureDevOpsOrgOf("acme-org")).toBe("acme-org");
  expect(azureDevOpsOrgOf(" https://dev.azure.com/acme-org ")).toBe("acme-org");
  expect(azureDevOpsOrgOf("dev.azure.com/acme-org/Cards%20Team/_workitems/edit/101")).toBe("acme-org");
  expect(azureDevOpsOrgOf("https://acme-org.visualstudio.com/Cards")).toBe("acme-org");
  for (const wrong of [
    "",
    "-acme",
    "acme org",
    "https://evil.example.com/acme",
    "http://dev.azure.com/acme",
    "https://u:p@dev.azure.com/acme",
    "https://dev.azure.com:8443/acme",
    "https://dev.azure.com/",
  ]) {
    expect(azureDevOpsOrgOf(wrong)).toBeNull();
  }
});

test("a token connects to its organization, sealed, named after its person; a refused one or a missing organization fails the connect", async () => {
  const ado = fakeAdo();
  await world(ado.http);
  const row = await connect(ado.http);
  expect(row).toMatchObject({
    connector: "azure-devops",
    authType: "api_key",
    serverUrl: "https://dev.azure.com/acme-org",
    accountLabel: "acme-org (Robô Popcode)",
    accountId: "acme-org:u-1",
  });
  expect(ado.calls.map((c) => c.url.pathname)).toEqual(["/acme-org/_apis/connectionData"]);
  expect(ado.calls[0]?.auth).toBe(BASIC);
  expect((await openConnectionSecret([f.keyWrapper], row))?.apiKey).toBe(PAT);
  const [stored] = await f.db
    .select({ ciphertext: schema.connectorConnections.secretCiphertext })
    .from(schema.connectorConnections)
    .where(eq(schema.connectorConnections.id, row.id));
  expect(Buffer.from(stored?.ciphertext ?? "").toString("latin1")).not.toContain(PAT.slice(0, 20));

  await expect(
    createApiKeyConnection(deps(ado.http), f.owner.id, f.org.id, { connector: "azure-devops", apiKey: PAT }),
  ).rejects.toThrow("organization's name");
  await expect(connect(ado.http, "https://evil.example.com/acme-org")).rejects.toThrow("organization's name");
  const refused = fakeAdo(() => new Response("", { status: 401 }));
  await expect(connect(refused.http)).rejects.toThrow("refused this token for the organization acme-org");
});

test("reads: projects, a WIQL query with its work items in order, and one work item in full as text", async () => {
  const ado = fakeAdo();
  const ctx = await world(ado.http);
  await connect(ado.http);
  ado.calls.length = 0;

  const projects = dataOf((await call(ctx, "azure_devops_list_projects", {})).content);
  expect(projects).toEqual({
    organization: "acme-org",
    projects: [{ name: "Cards Team", description: null, state: "wellFormed", lastUpdated: null }],
  });

  const wiql = "SELECT [System.Id] FROM WorkItems WHERE [System.State] <> 'Closed'";
  const found = dataOf(
    (await call(ctx, "azure_devops_query_work_items", { project: "Cards Team", wiql, top: 10 })).content,
  );
  const [, ask, batch] = ado.calls;
  expect(ask).toMatchObject({ method: "POST", body: { query: wiql } });
  // One more than asked, to tell a cut answer from a whole one.
  expect(ask?.url.searchParams.get("$top")).toBe("11");
  expect(found.more).toBeUndefined();
  expect(batch?.body).toMatchObject({ ids: [101, 103], errorPolicy: "Omit" });
  expect(found.count).toBe(2);
  expect(found.workItems[0]).toEqual({
    id: 101,
    type: "User Story",
    title: "Carteira digital no menu",
    state: "Active",
    assignedTo: "Ana Souza <ana@example.com>",
    iteration: "Cards Team\\Sprint 5",
    area: "Cards Team\\Mobile",
    tags: ["iOS", "Firebase"],
    priority: 2,
    parent: 90,
    changed: null,
    project: "Cards Team",
    link: "https://dev.azure.com/acme-org/Cards%20Team/_workitems/edit/101",
  });
  expect(found.workItems[1]).toMatchObject({ id: 103, title: "Bug do login" });

  const item = dataOf((await call(ctx, "azure_devops_get_work_item", { id: 101 })).content);
  expect(item.description).toContain("Mostrar a carteira só com a flag ligada.");
  expect(item.description).not.toContain("<");
  expect(item.acceptanceCriteria).toContain("- Flag desligada esconde");
  expect(item.links).toEqual([
    { link: "parent", id: 90 },
    { link: "child", id: 102 },
  ]);
  expect(item.fields).toEqual({ "Custom.Squad": "Emissão" });
  expect(item.comments).toEqual([{ by: "Bia", at: "2026-12-16T10:00:00Z", text: "Falta o endpoint & o contrato" }]);
  expect(ado.calls.every((c) => c.auth === BASIC)).toBe(true);
  expect(ado.calls.map((c) => c.url.searchParams.get("api-version"))).toEqual([
    "7.1",
    "7.1",
    "7.1",
    "7.1",
    "7.1-preview.4",
  ]);

  // A query that finds more than top says so.
  const cut = dataOf(
    (await call(ctx, "azure_devops_query_work_items", { project: "Cards Team", wiql, top: 1 })).content,
  );
  expect(cut.count).toBe(1);
  expect(cut.more).toContain("more than 1");
});

test("a token made for Work Items alone connects, and listing projects says which scope it lacks without unplugging it", async () => {
  const ado = fakeAdo((seen) =>
    seen.url.pathname.endsWith("/_apis/projects") ? new Response("", { status: 401 }) : undefined,
  );
  const ctx = await world(ado.http);
  const row = await connect(ado.http);
  expect(row.accountLabel).toBe("acme-org (Robô Popcode)");
  const out = await call(ctx, "azure_devops_list_projects", {});
  expect(out).toMatchObject({ isError: true, data: { code: "connector.refused" } });
  expect(out.content).toContain("Project and Team (Read)");
  const [kept] = await f.db
    .select({ status: schema.connectorConnections.status })
    .from(schema.connectorConnections)
    .where(eq(schema.connectorConnections.id, row.id));
  expect(kept?.status).not.toBe("needs_reconnect");
});

test("writes ask a person first, then send a JSON Patch whose text can't turn into markup", async () => {
  const ado = fakeAdo();
  const ctx = await world(ado.http);
  await connect(ado.http);
  const ask = await f.tools?.invoke(ctx, {
    toolUseId: "tu_create",
    name: "azure_devops_create_work_item",
    input: {
      project: "Cards Team",
      type: "Task",
      title: "Nova",
      why: "The user story 101 has no iOS task yet, and the sprint starts on Monday.",
    },
  });
  expect(ask?.type).toBe("approval");
  ado.calls.length = 0;

  const made = await runWrite(ctx, ado.http, "azure_devops_create_work_item", {
    project: "Cards Team",
    type: "Task",
    title: "Nova",
    description: "Linha 1\n<script>x</script> & mais",
    tags: ["ios", " "],
    parent_id: 101,
  });
  expect(made.isError).toBeFalsy();
  const [sent] = ado.calls;
  expect(sent).toMatchObject({ method: "POST", type: "application/json-patch+json" });
  expect(sent?.url.pathname).toBe("/acme-org/Cards%20Team/_apis/wit/workitems/$Task");
  expect(sent?.body).toEqual([
    { op: "add", path: "/fields/System.Title", value: "Nova" },
    { op: "add", path: "/fields/System.Description", value: "Linha 1<br>&lt;script&gt;x&lt;/script&gt; &amp; mais" },
    { op: "add", path: "/fields/System.Tags", value: "ios" },
    {
      op: "add",
      path: "/relations/-",
      value: {
        rel: "System.LinkTypes.Hierarchy-Reverse",
        url: "https://dev.azure.com/acme-org/_apis/wit/workItems/101",
      },
    },
  ]);
  expect(JSON.parse(made.content)).toMatchObject({ created: { id: 200, title: "Nova", state: "New" } });

  ado.calls.length = 0;
  await runWrite(ctx, ado.http, "azure_devops_update_work_item", { id: 101, state: "Resolved", assigned_to: "" });
  expect(ado.calls[0]).toMatchObject({ method: "PATCH" });
  expect(ado.calls[0]?.url.pathname).toBe("/acme-org/_apis/wit/workitems/101");
  expect(ado.calls[0]?.body).toEqual([
    { op: "add", path: "/fields/System.State", value: "Resolved" },
    { op: "add", path: "/fields/System.AssignedTo", value: "" },
  ]);
  const nothing = await runWrite(ctx, ado.http, "azure_devops_update_work_item", { id: 101 });
  expect(nothing).toMatchObject({ isError: true, data: { code: "connector.refused" } });

  ado.calls.length = 0;
  const said = await runWrite(ctx, ado.http, "azure_devops_comment_work_item", { id: 101, text: "Feito <b>hoje</b>" });
  expect(ado.calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual([
    "GET /acme-org/_apis/wit/workitems/101",
    "POST /acme-org/Cards%20Team/_apis/wit/workItems/101/comments",
  ]);
  expect(ado.calls[1]?.body).toEqual({ text: "Feito &lt;b&gt;hoje&lt;/b&gt;" });
  expect(JSON.parse(said.content)).toEqual({
    commented: {
      workItem: 101,
      commentId: 55,
      link: "https://dev.azure.com/acme-org/Cards%20Team/_workitems/edit/101",
    },
  });
});

test("refusals in words: a revoked token marks the connection to reconnect, a missing work item says so", async () => {
  let revoked = false;
  const ado = fakeAdo((seen) =>
    revoked && seen.url.pathname.includes("/wit/") ? new Response("", { status: 401 }) : undefined,
  );
  const ctx = await world(ado.http);
  const row = await connect(ado.http);
  const missing = await call(ctx, "azure_devops_get_work_item", { id: 9 });
  expect(missing).toMatchObject({ isError: true, data: { code: "connector.refused" } });
  expect(missing.content).toContain("doesn't know it");

  revoked = true;
  const out = await call(ctx, "azure_devops_get_work_item", { id: 101 });
  expect(out).toMatchObject({ isError: true, data: { code: "connector.needs_reconnect" } });
  const [marked] = await f.db
    .select({ status: schema.connectorConnections.status })
    .from(schema.connectorConnections)
    .where(eq(schema.connectorConnections.id, row.id));
  expect(marked?.status).toBe("needs_reconnect");
});

test("one token per project: another person's token is another account beside the first, the same person's replaces only theirs", async () => {
  const OTHER = "otherpat0123456789abcdefghijklmnopqrstuvwxyz";
  const OTHER_BASIC = `Basic ${Buffer.from(`:${OTHER}`).toString("base64")}`;
  const THIRD = "thirdpat0123456789abcdefghijklmnopqrstuvwxyz";
  const THIRD_BASIC = `Basic ${Buffer.from(`:${THIRD}`).toString("base64")}`;
  // Each token is its own person to Azure DevOps.
  const ado = fakeAdo((seen) =>
    seen.url.pathname === "/acme-org/_apis/connectionData" && seen.auth === OTHER_BASIC
      ? Response.json({ authenticatedUser: { id: "u-2", providerDisplayName: "Bia Lima" } })
      : seen.url.pathname === "/acme-org/_apis/connectionData" && seen.auth === THIRD_BASIC
        ? Response.json({ authenticatedUser: { id: "u-3", providerDisplayName: "Caio Reis" } })
        : undefined,
  );
  const ctx = await world(ado.http);
  const first = await connect(ado.http);
  const second = await createApiKeyConnection(deps(ado.http), f.owner.id, f.org.id, {
    connector: "azure-devops",
    apiKey: OTHER,
    serverUrl: "acme-org",
  });
  const live = () =>
    f.db
      .select({ id: schema.connectorConnections.id, account: schema.connectorConnections.accountLabel })
      .from(schema.connectorConnections)
      .where(eq(schema.connectorConnections.connector, "azure-devops"))
      .then((rows) => rows);
  expect(second.id).not.toBe(first.id);
  expect(second.toolPrefix).toBe("azure-devops_2");
  const [a, b] = await Promise.all([
    f.db.select().from(schema.connectorConnections).where(eq(schema.connectorConnections.id, first.id)),
    f.db.select().from(schema.connectorConnections).where(eq(schema.connectorConnections.id, second.id)),
  ]);
  expect(a[0]?.revokedAt).toBeNull();
  expect(b[0]?.accountLabel).toBe("acme-org (Bia Lima)");

  // Each account's tools call with its own token.
  ado.calls.length = 0;
  await call(ctx, "azure_devops_list_projects", {});
  await call(ctx, "azure_devops_2_list_projects", {});
  expect(ado.calls.map((c) => c.auth)).toEqual([BASIC, OTHER_BASIC]);

  // The first person's new token replaces their connection alone, and keeps its tools' names.
  const again = await connect(ado.http);
  const rows = await live();
  const [old] = await f.db
    .select({ revokedAt: schema.connectorConnections.revokedAt })
    .from(schema.connectorConnections)
    .where(eq(schema.connectorConnections.id, first.id));
  expect(old?.revokedAt).not.toBeNull();
  expect(again.toolPrefix).toBe("azure-devops");
  const [still] = await f.db
    .select({ revokedAt: schema.connectorConnections.revokedAt })
    .from(schema.connectorConnections)
    .where(eq(schema.connectorConnections.id, second.id));
  expect(still?.revokedAt).toBeNull();
  expect(rows).toHaveLength(3);

  // "Reconectar" on the second account with a token of the first person, who has their own: refused, nothing changes.
  await expect(
    createApiKeyConnection(deps(ado.http), f.owner.id, f.org.id, {
      connector: "azure-devops",
      apiKey: PAT,
      serverUrl: "acme-org",
      connectionId: second.id,
    }),
  ).rejects.toThrow("already connected");
  // With a third person's token it replaces that connection alone, and keeps its tools' names.
  const swapped = await createApiKeyConnection(deps(ado.http), f.owner.id, f.org.id, {
    connector: "azure-devops",
    apiKey: THIRD,
    serverUrl: "acme-org",
    connectionId: second.id,
  });
  const liveNow = await f.db
    .select({ id: schema.connectorConnections.id, revokedAt: schema.connectorConnections.revokedAt })
    .from(schema.connectorConnections)
    .where(eq(schema.connectorConnections.connector, "azure-devops"));
  const alive = liveNow.filter((r) => r.revokedAt === null).map((r) => r.id);
  expect(alive.sort()).toEqual([again.id, swapped.id].sort());
  expect(swapped).toMatchObject({ toolPrefix: "azure-devops_2", accountLabel: "acme-org (Caio Reis)" });
});
