import { htmlToText } from "@agenteschat/adapters";
import type { ConnectionSecret } from "../connections";
import { json, type NativeCall, NativeError, type NativeService, type NativeTool, str } from "./types";

/**
 * Azure DevOps (ADR 0170, addendum of 2026-12-17): one organization's Boards through its REST API, connected by a
 * personal access token and the organization's name. Microsoft's hosted MCP server signs in with Microsoft Entra
 * alone, and the one that takes a token runs on a person's computer, so the API is called from here. Work items are
 * other people's words (read as data); every write asks a person first (the catalog's `sensitive`).
 */

export const AZURE_DEVOPS_HOST = "https://dev.azure.com";
/** The REST API's version every call names (the board's sync too, `issue-sync.ts`). */
export const AZURE_DEVOPS_API = "api-version=7.1";
const API = AZURE_DEVOPS_API;
/** The comments API is still a preview in 7.1. */
const COMMENTS_API = "api-version=7.1-preview.4";
/** A batch read takes at most 200 ids, so a query returns at most that many work items. */
const QUERY_MAX = 200;
const QUERY_DEFAULT = 50;
/** A description, acceptance criteria or comment, cut to this many characters. */
const TEXT_MAX = 8_000;
const COMMENTS_MAX = 20;
/** An organization's name: letters, digits and hyphens, not starting or ending with a hyphen, at most 50. */
const ORG_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,48}[A-Za-z0-9])?$/;

/**
 * The organization a typed name or address names: `acme`, `https://dev.azure.com/acme/Project/…` or
 * `acme.visualstudio.com`. Null when it names none: an Azure DevOps Server of a company's own isn't reached from here.
 */
export function azureDevOpsOrgOf(typed: string | null | undefined): string | null {
  const s = (typed ?? "").trim();
  if (!s) return null;
  if (ORG_NAME.test(s)) return s;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  let name = "";
  if (host === "dev.azure.com") {
    try {
      name = decodeURIComponent(url.pathname.split("/")[1] ?? "");
    } catch {
      return null;
    }
  } else if (host.endsWith(".visualstudio.com")) {
    name = host.slice(0, -".visualstudio.com".length);
  }
  return ORG_NAME.test(name) ? name : null;
}

/** The organization's address as the connection keeps it. */
export const azureDevOpsOrgUrl = (org: string) => `${AZURE_DEVOPS_HOST}/${org}`;

const tokenOf = (secret: ConnectionSecret) => {
  const token = secret.apiKey?.trim();
  if (!token) throw new NativeError("connector.needs_reconnect", "The Azure DevOps token is missing: reconnect it.");
  return token;
};

/** A personal access token goes as HTTP Basic with no user name. */
const basic = (secret: ConnectionSecret) => `Basic ${Buffer.from(`:${tokenOf(secret)}`).toString("base64")}`;

function orgOfConnection(call: Pick<NativeCall, "connection">) {
  const org = azureDevOpsOrgOf(call.connection.serverUrl);
  if (!org) {
    throw new NativeError(
      "connector.needs_reconnect",
      "This Azure DevOps connection names no organization: reconnect it with the organization's name.",
    );
  }
  return org;
}

/** A path segment (a project, a team, a work item type) as the address takes it. */
export const seg = (v: string) => encodeURIComponent(v);

export interface Ask {
  method?: "GET" | "POST" | "PATCH";
  body?: unknown;
  /** Writes to a work item take a JSON Patch document. */
  patch?: true;
}

/**
 * One call to Azure DevOps with the connection's token. A refused token is `connector.needs_reconnect`; the others are
 * the vendor's words, as an agent and the board's sync read them (ADR 0315 §5).
 */
export async function ado(http: typeof fetch, secret: ConnectionSecret, url: string, ask: Ask = {}): Promise<unknown> {
  let res: Response;
  try {
    res = await http(url, {
      method: ask.method ?? "GET",
      headers: {
        authorization: basic(secret),
        accept: "application/json",
        // A refused token answers 401 rather than a sign-in page.
        "x-tfs-fedauthredirect": "Suppress",
        ...(ask.body === undefined
          ? {}
          : { "content-type": ask.patch ? "application/json-patch+json" : "application/json" }),
      },
      ...(ask.body === undefined ? {} : { body: JSON.stringify(ask.body) }),
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new NativeError("connector.failed", "Azure DevOps didn't answer. Try again in a minute.");
  }
  const type = res.headers.get("content-type") ?? "";
  // A sign-in page (203, a redirect) is a token Azure DevOps doesn't take.
  if (res.status === 401 || res.status === 203 || (res.status >= 300 && res.status < 400)) {
    throw new NativeError(
      "connector.needs_reconnect",
      "Azure DevOps refused the token (expired, revoked, or not for this organization): someone who manages connectors reconnects it with a new one.",
    );
  }
  if (res.ok && type.includes("json")) return (await res.json().catch(() => null)) as unknown;
  if (res.ok) {
    throw new NativeError("connector.unknown_result", "Azure DevOps answered with something that isn't JSON.");
  }
  if (res.status === 429) {
    const wait = Number(res.headers.get("retry-after"));
    throw new NativeError(
      "connector.rate_limited",
      "Azure DevOps is holding this token back for a while (too many calls). Try again later.",
      wait > 0 ? new Date(Date.now() + wait * 1000) : undefined,
    );
  }
  if (res.status >= 500)
    throw new NativeError("connector.failed", "Azure DevOps is busy right now. Try again in a minute.");
  const said = await res.text().catch(() => "");
  let message = said;
  try {
    const parsed = JSON.parse(said) as { message?: unknown };
    if (typeof parsed.message === "string") message = parsed.message;
  } catch {}
  message = message.replace(/\s+/g, " ").trim().slice(0, 400);
  const prefix =
    res.status === 403
      ? "Azure DevOps refused it: the token's scopes (Work Items) or its person's permissions in that project don't allow it."
      : res.status === 404
        ? "Azure DevOps doesn't know it (a project, team or work item that doesn't exist, or one the token can't see)."
        : "Azure DevOps refused it.";
  throw new NativeError(
    "connector.refused",
    message ? `${prefix} It said: "${message}"` : `${prefix} HTTP ${res.status}`,
  );
}

// ── Reading what Azure DevOps answers ──────────────────────────────────────────

type Fields = Record<string, unknown>;
export const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
export const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const cut = (s: string, max = TEXT_MAX) => (s.length > max ? `${s.slice(0, max)}… (cut)` : s);

/** A rich text field (HTML) as plain text. */
export const textOf = (v: unknown) => {
  const s = str(v);
  return s ? cut(htmlToText(s).trim()) : "";
};

/** A person field: an identity (`{ displayName, uniqueName }`) or, in older answers, "Name <email>". */
function personOf(v: unknown): string | null {
  if (typeof v === "string") return v || null;
  const p = record(v);
  const name = str(p.displayName);
  const unique = str(p.uniqueName);
  if (!name && !unique) return null;
  return name && unique && name !== unique ? `${name} <${unique}>` : name || unique;
}

export const tagsOf = (v: unknown) =>
  str(v)
    .split(";")
    .map((t) => t.trim())
    .filter(Boolean);

/** A work item's page, where a person opens it. */
export const linkOf = (org: string, project: string, id: number) =>
  `${azureDevOpsOrgUrl(org)}/${seg(project)}/_workitems/edit/${id}`;

const SUMMARY_FIELDS = [
  "System.Id",
  "System.WorkItemType",
  "System.Title",
  "System.State",
  "System.Reason",
  "System.AssignedTo",
  "System.TeamProject",
  "System.IterationPath",
  "System.AreaPath",
  "System.Tags",
  "System.Parent",
  "System.ChangedDate",
  "Microsoft.VSTS.Common.Priority",
];

/** What a list shows of a work item. */
function summaryOf(org: string, id: number, f: Fields) {
  const project = str(f["System.TeamProject"]);
  return {
    id,
    type: str(f["System.WorkItemType"]),
    title: str(f["System.Title"]),
    state: str(f["System.State"]),
    assignedTo: personOf(f["System.AssignedTo"]),
    iteration: str(f["System.IterationPath"]) || null,
    area: str(f["System.AreaPath"]) || null,
    tags: tagsOf(f["System.Tags"]),
    priority: typeof f["Microsoft.VSTS.Common.Priority"] === "number" ? f["Microsoft.VSTS.Common.Priority"] : null,
    parent: typeof f["System.Parent"] === "number" ? f["System.Parent"] : null,
    changed: str(f["System.ChangedDate"]) || null,
    project,
    link: project ? linkOf(org, project, id) : null,
  };
}

/** The fields a work item's read shows on their own, beside the summary. */
const READ_FIELDS = new Set([
  ...SUMMARY_FIELDS,
  "System.Description",
  "Microsoft.VSTS.Common.AcceptanceCriteria",
  "Microsoft.VSTS.TCM.ReproSteps",
  "System.CreatedBy",
  "System.CreatedDate",
  "System.ChangedBy",
]);
/** Bookkeeping no one asks about. */
const NOISE =
  /^System\.(Rev|Watermark|AuthorizedAs|AuthorizedDate|RevisedDate|PersonId|BoardColumnDone|CommentCount|NodeName|AreaId|IterationId|AreaLevel\d|IterationLevel\d|TeamProject|Id)$/;

/** The rest of a work item's fields (a company's own included), each short. */
function otherFieldsOf(f: Fields) {
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(f)) {
    if (READ_FIELDS.has(name) || NOISE.test(name) || value === null || value === "") continue;
    if (typeof value === "number" || typeof value === "boolean") out[name] = value;
    else if (typeof value === "string") out[name] = cut(/<[a-z][\s\S]*>/i.test(value) ? htmlToText(value) : value, 500);
    else {
      const person = personOf(value);
      if (person) out[name] = person;
    }
  }
  return out;
}

/** The work item an API link ends in (`…/_apis/wit/workItems/42`). */
const idOfLink = (url: unknown) => {
  const m = /\/workItems\/(\d+)$/i.exec(str(url));
  return m ? Number(m[1]) : null;
};

const LINK_NAMES: Record<string, string> = {
  "System.LinkTypes.Hierarchy-Reverse": "parent",
  "System.LinkTypes.Hierarchy-Forward": "child",
  "System.LinkTypes.Related": "related",
  "System.LinkTypes.Dependency-Forward": "successor",
  "System.LinkTypes.Dependency-Reverse": "predecessor",
};

function relationsOf(relations: unknown) {
  const items: { link: string; id: number }[] = [];
  const other: { kind: string; url: string; name?: string }[] = [];
  for (const raw of list(relations)) {
    const r = record(raw);
    const rel = str(r.rel);
    const id = idOfLink(r.url);
    if (id !== null && LINK_NAMES[rel]) items.push({ link: LINK_NAMES[rel], id });
    else if (rel === "Hyperlink" || rel === "ArtifactLink" || rel === "AttachedFile") {
      const name = str(record(r.attributes).name);
      other.push({ kind: rel, url: str(r.url), ...(name ? { name } : {}) });
    }
  }
  return { items, other };
}

// ── Writing ──────────────────────────────────────────────────────────────────

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Plain text the agent wrote, as the HTML a rich text field keeps: its lines kept, nothing in it read as markup. */
const htmlOf = (text: string) =>
  text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => escapeHtml(line))
    .join("<br>");

type PatchOp = { op: "add"; path: string; value: unknown };

/** The fields a create or an update sets, as JSON Patch operations. */
function fieldOps(input: Record<string, unknown>): PatchOp[] {
  const ops: PatchOp[] = [];
  const set = (field: string, value: unknown) => ops.push({ op: "add", path: `/fields/${field}`, value });
  if (typeof input.title === "string") set("System.Title", input.title);
  if (typeof input.state === "string") set("System.State", input.state);
  if (typeof input.description === "string") set("System.Description", htmlOf(input.description));
  if (typeof input.acceptance_criteria === "string")
    set("Microsoft.VSTS.Common.AcceptanceCriteria", htmlOf(input.acceptance_criteria));
  if (typeof input.repro_steps === "string") set("Microsoft.VSTS.TCM.ReproSteps", htmlOf(input.repro_steps));
  if (typeof input.assigned_to === "string") set("System.AssignedTo", input.assigned_to.trim());
  if (typeof input.iteration_path === "string") set("System.IterationPath", input.iteration_path);
  if (typeof input.area_path === "string") set("System.AreaPath", input.area_path);
  if (Array.isArray(input.tags))
    set(
      "System.Tags",
      input.tags
        .map((t) => String(t).trim())
        .filter(Boolean)
        .join("; "),
    );
  if (typeof input.priority === "number") set("Microsoft.VSTS.Common.Priority", input.priority);
  return ops;
}

const parentOp = (org: string, parent: number): { op: "add"; path: string; value: unknown } => ({
  op: "add",
  path: "/relations/-",
  value: { rel: "System.LinkTypes.Hierarchy-Reverse", url: `${azureDevOpsOrgUrl(org)}/_apis/wit/workItems/${parent}` },
});

/** What a write answers: the work item as it is now. */
function written(org: string, item: unknown) {
  const w = record(item);
  const id = Number(w.id);
  return summaryOf(org, id, record(w.fields));
}

const idOf = (v: unknown) => {
  const n = Math.trunc(Number(v));
  if (!(n > 0)) throw new NativeError("connector.refused", "Give the work item's number (its id), like 397903.");
  return n;
};

const needText = (input: Record<string, unknown>, field: string) => {
  const v = str(input[field]).trim();
  if (!v) throw new NativeError("connector.refused", `${field} is required.`);
  return v;
};

// ── The tools ────────────────────────────────────────────────────────────────

const project = {
  type: "string",
  minLength: 1,
  maxLength: 256,
  description: "The project's name, as list_projects shows it.",
} as const;
const team = {
  type: "string",
  maxLength: 256,
  description: "A team of the project. None: the project's default team.",
} as const;
const workItemId = { type: "integer", minimum: 1, description: "The work item's number (its id)." } as const;
const textField = (description: string) => ({ type: "string", maxLength: 20_000, description }) as const;
const writeFields = {
  description: textField("The description, as plain text (line breaks kept)."),
  acceptance_criteria: textField("Acceptance criteria, as plain text (User Story, Product Backlog Item, Feature)."),
  repro_steps: textField("Repro steps, as plain text (Bug)."),
  assigned_to: {
    type: "string",
    maxLength: 256,
    description: 'Who it is assigned to, by their email as Azure DevOps knows it. "" unassigns it.',
  },
  iteration_path: {
    type: "string",
    maxLength: 512,
    description: "The sprint, by its path (list_iterations), like Project\\Sprint 12.",
  },
  area_path: { type: "string", maxLength: 512, description: "The area, by its path, like Project\\Team." },
  tags: {
    type: "array",
    items: { type: "string", maxLength: 100 },
    maxItems: 30,
    description: "Its tags: the whole list, replacing the ones it has.",
  },
  priority: { type: "integer", minimum: 1, maximum: 4, description: "1 (highest) to 4." },
} as const;

const tools: Record<string, NativeTool> = {
  list_projects: {
    description: "The organization's projects the token reaches: name, description and state.",
    input: { properties: {} },
    external: true,
    async run(_input, call) {
      const org = orgOfConnection(call);
      // Listing projects takes the Project and Team scope, which a token made for Work Items alone lacks: its refusal
      // says so, and leaves the connection alone (the work item tools still work).
      const data = record(
        await ado(call.http, call.secret, `${azureDevOpsOrgUrl(org)}/_apis/projects?$top=200&${API}`).catch(
          (error: unknown) => {
            if (error instanceof NativeError && error.code === "connector.needs_reconnect") {
              throw new NativeError(
                "connector.refused",
                "Azure DevOps refused to list the projects: the token needs the Project and Team (Read) scope for that. Ask a person for a project's name instead.",
              );
            }
            throw error;
          },
        ),
      );
      const projects = list(data.value).map((raw) => {
        const p = record(raw);
        return {
          name: str(p.name),
          description: cut(str(p.description), 300) || null,
          state: str(p.state) || null,
          lastUpdated: str(p.lastUpdateTime) || null,
        };
      });
      return json({ organization: org, projects });
    },
  },

  list_iterations: {
    description:
      "A team's sprints (iterations), with their dates and timeFrame: past, current or future. The current sprint is the one with timeFrame current, the next one the first future one. Use a sprint's path in WIQL ([System.IterationPath] = '…') or to move a work item.",
    input: {
      properties: {
        project,
        team,
        current_only: { type: "boolean", description: "Only the sprint going on now." },
      },
      required: ["project"],
    },
    external: true,
    async run(input, call) {
      const org = orgOfConnection(call);
      const name = needText(input, "project");
      const teamName = str(input.team).trim();
      const where = `${azureDevOpsOrgUrl(org)}/${seg(name)}${teamName ? `/${seg(teamName)}` : ""}`;
      const timeframe = input.current_only === true ? "$timeframe=current&" : "";
      const data = record(
        await ado(call.http, call.secret, `${where}/_apis/work/teamsettings/iterations?${timeframe}${API}`),
      );
      const iterations = list(data.value).map((raw) => {
        const it = record(raw);
        const at = record(it.attributes);
        return {
          name: str(it.name),
          path: str(it.path),
          start: str(at.startDate) || null,
          finish: str(at.finishDate) || null,
          timeFrame: str(at.timeFrame) || null,
        };
      });
      return json({ project: name, team: teamName || null, iterations });
    },
  },

  query_work_items: {
    description: [
      "Find work items with a WIQL query, in one project: their type, title, state, assignee, sprint, area, tags, priority and parent, in the query's order.",
      "Select [System.Id] only; the fields come back on their own. Example: SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.WorkItemType] IN ('User Story', 'Bug') AND [System.State] NOT IN ('Done', 'Closed', 'Removed') AND [System.IterationPath] UNDER 'Project\\Sprint 12' ORDER BY [System.ChangedDate] DESC.",
      "@project, @me, @today and @CurrentIteration work (@CurrentIteration is the team's: give team). A tree query (FROM WorkItemLinks) returns every work item it reaches.",
      `At most ${QUERY_MAX} work items; read one in full with get_work_item.`,
    ].join(" "),
    input: {
      properties: {
        project,
        team,
        wiql: { type: "string", minLength: 1, maxLength: 32_000, description: "The WIQL query." },
        top: {
          type: "integer",
          minimum: 1,
          maximum: QUERY_MAX,
          description: `How many at most. Default ${QUERY_DEFAULT}.`,
        },
      },
      required: ["project", "wiql"],
    },
    external: true,
    async run(input, call) {
      const org = orgOfConnection(call);
      const name = needText(input, "project");
      const wiql = needText(input, "wiql");
      const teamName = str(input.team).trim();
      const top = Math.min(Math.max(Math.trunc(Number(input.top)) || QUERY_DEFAULT, 1), QUERY_MAX);
      const base = `${azureDevOpsOrgUrl(org)}/${seg(name)}`;
      const found = record(
        await ado(
          call.http,
          call.secret,
          `${base}${teamName ? `/${seg(teamName)}` : ""}/_apis/wit/wiql?$top=${top + 1}&${API}`,
          {
            method: "POST",
            body: { query: wiql },
          },
        ),
      );
      const ids: number[] = [];
      const add = (v: unknown) => {
        const id = Number(record(v).id);
        if (id > 0 && !ids.includes(id)) ids.push(id);
      };
      for (const w of list(found.workItems)) add(w);
      for (const r of list(found.workItemRelations)) {
        const rel = record(r);
        add(rel.source);
        add(rel.target);
      }
      const picked = ids.slice(0, top);
      if (picked.length === 0) return json({ project: name, count: 0, workItems: [] });
      const batch = record(
        await ado(call.http, call.secret, `${base}/_apis/wit/workitemsbatch?${API}`, {
          method: "POST",
          body: { ids: picked, fields: SUMMARY_FIELDS, errorPolicy: "Omit" },
        }),
      );
      const byId = new Map<number, Fields>();
      for (const raw of list(batch.value)) {
        const w = record(raw);
        if (Number(w.id) > 0) byId.set(Number(w.id), record(w.fields));
      }
      const workItems = picked.flatMap((id) => {
        const f = byId.get(id);
        return f ? [summaryOf(org, id, f)] : [];
      });
      return json({
        project: name,
        count: workItems.length,
        ...(ids.length > top
          ? { more: `The query found more than ${top}: narrow it, or raise top (at most ${QUERY_MAX}).` }
          : {}),
        workItems,
      });
    },
  },

  get_work_item: {
    description:
      "One work item in full: its fields (the organization's own too), description, acceptance criteria or repro steps as text, its parent, children and other links, and its latest comments.",
    input: {
      properties: {
        id: workItemId,
        comments: { type: "boolean", description: `Also its ${COMMENTS_MAX} latest comments. Default true.` },
      },
      required: ["id"],
    },
    external: true,
    async run(input, call) {
      const org = orgOfConnection(call);
      const id = idOf(input.id);
      const item = record(
        await ado(
          call.http,
          call.secret,
          `${azureDevOpsOrgUrl(org)}/_apis/wit/workitems/${id}?$expand=relations&${API}`,
        ),
      );
      const f = record(item.fields);
      const summary = summaryOf(org, id, f);
      const { items, other } = relationsOf(item.relations);
      let comments: { by: string | null; at: string | null; text: string }[] | undefined;
      let commentCount: number | undefined;
      if (input.comments !== false && summary.project) {
        const said = record(
          await ado(
            call.http,
            call.secret,
            `${azureDevOpsOrgUrl(org)}/${seg(summary.project)}/_apis/wit/workItems/${id}/comments?$top=${COMMENTS_MAX}&order=desc&${COMMENTS_API}`,
          ),
        );
        commentCount = typeof said.totalCount === "number" ? said.totalCount : undefined;
        comments = list(said.comments).map((raw) => {
          const c = record(raw);
          return { by: personOf(c.createdBy), at: str(c.createdDate) || null, text: textOf(c.text) };
        });
      }
      return json({
        ...summary,
        createdBy: personOf(f["System.CreatedBy"]),
        created: str(f["System.CreatedDate"]) || null,
        changedBy: personOf(f["System.ChangedBy"]),
        description: textOf(f["System.Description"]) || null,
        acceptanceCriteria: textOf(f["Microsoft.VSTS.Common.AcceptanceCriteria"]) || null,
        reproSteps: textOf(f["Microsoft.VSTS.TCM.ReproSteps"]) || null,
        fields: otherFieldsOf(f),
        links: items,
        ...(other.length > 0 ? { attachmentsAndLinks: other } : {}),
        ...(comments ? { comments, ...(commentCount !== undefined ? { commentCount } : {}) } : {}),
      });
    },
  },

  create_work_item: {
    description:
      "Create a work item in a project: a User Story, Bug, Task or any type the project's process has, with its title and, optionally, description, acceptance criteria, assignee, sprint, area, tags, priority and parent.",
    input: {
      properties: {
        project,
        type: {
          type: "string",
          minLength: 1,
          maxLength: 128,
          description: "Its type, as the project's process names it: User Story, Bug, Task…",
        },
        title: { type: "string", minLength: 1, maxLength: 255 },
        ...writeFields,
        parent_id: {
          type: "integer",
          minimum: 1,
          description: "The work item it goes under (a Task under its User Story).",
        },
      },
      required: ["project", "type", "title"],
    },
    async run(input, call) {
      const org = orgOfConnection(call);
      const name = needText(input, "project");
      const type = needText(input, "type");
      needText(input, "title");
      const ops = fieldOps({ ...input, state: undefined });
      if (input.parent_id !== undefined) ops.push(parentOp(org, idOf(input.parent_id)) as PatchOp);
      const item = await ado(
        call.http,
        call.secret,
        `${azureDevOpsOrgUrl(org)}/${seg(name)}/_apis/wit/workitems/$${seg(type)}?${API}`,
        { method: "POST", body: ops, patch: true },
      );
      return json({ created: written(org, item) });
    },
  },

  update_work_item: {
    description:
      "Change a work item: its state (the states its type's workflow has: Azure DevOps says which when one doesn't exist), title, description, acceptance criteria, repro steps, assignee, sprint, area, tags or priority. Only what is given changes.",
    input: {
      properties: {
        id: workItemId,
        state: { type: "string", maxLength: 128, description: "Its new state, like Active, Resolved or Closed." },
        title: { type: "string", minLength: 1, maxLength: 255 },
        ...writeFields,
      },
      required: ["id"],
    },
    async run(input, call) {
      const org = orgOfConnection(call);
      const id = idOf(input.id);
      const ops = fieldOps(input);
      if (ops.length === 0) throw new NativeError("connector.refused", "Nothing to change: give at least one field.");
      const item = await ado(call.http, call.secret, `${azureDevOpsOrgUrl(org)}/_apis/wit/workitems/${id}?${API}`, {
        method: "PATCH",
        body: ops,
        patch: true,
      });
      return json({ updated: written(org, item) });
    },
  },

  comment_work_item: {
    description: "Comment on a work item, as the token's person. Plain text; line breaks are kept.",
    input: {
      properties: {
        id: workItemId,
        text: { type: "string", minLength: 1, maxLength: 20_000 },
      },
      required: ["id", "text"],
    },
    async run(input, call) {
      const org = orgOfConnection(call);
      const id = idOf(input.id);
      const text = needText(input, "text");
      // The comments API wants the work item's project in its address.
      const item = record(
        await ado(
          call.http,
          call.secret,
          `${azureDevOpsOrgUrl(org)}/_apis/wit/workitems/${id}?fields=System.TeamProject&${API}`,
        ),
      );
      const name = str(record(item.fields)["System.TeamProject"]);
      if (!name)
        throw new NativeError(
          "connector.unknown_result",
          "Azure DevOps didn't say which project that work item is in.",
        );
      const said = record(
        await ado(
          call.http,
          call.secret,
          `${azureDevOpsOrgUrl(org)}/${seg(name)}/_apis/wit/workItems/${id}/comments?${COMMENTS_API}`,
          {
            method: "POST",
            body: { text: htmlOf(text) },
          },
        ),
      );
      return json({ commented: { workItem: id, commentId: Number(said.id) || null, link: linkOf(org, name, id) } });
    },
  },
};

export const azureDevOps: NativeService = {
  tools,
  address(typed) {
    const org = azureDevOpsOrgOf(typed);
    if (!org) {
      throw new NativeError(
        "connector.refused",
        "Type the organization's name, or its address like https://dev.azure.com/your-organization.",
      );
    }
    return azureDevOpsOrgUrl(org);
  },
  // The token must reach the organization, whatever its scopes: who it is there is the proof, and names the connection.
  async account(secret, http, serverUrl) {
    const org = azureDevOpsOrgOf(serverUrl);
    if (!org) throw new NativeError("connector.refused", "Type the organization's name.");
    const refused = (error: unknown): never => {
      if (error instanceof NativeError && error.code === "connector.needs_reconnect") {
        throw new NativeError(
          "connector.refused",
          `Azure DevOps refused this token for the organization ${org}: check the name, and that the token is for that organization and not expired.`,
        );
      }
      throw error;
    };
    const me = record(
      record(await ado(http, secret, `${azureDevOpsOrgUrl(org)}/_apis/connectionData`).catch(refused))
        .authenticatedUser,
    );
    if (!str(me.id)) {
      throw new NativeError(
        "connector.refused",
        `Azure DevOps didn't say whose this token is in the organization ${org}.`,
      );
    }
    const person = str(me.providerDisplayName);
    return { label: person ? `${org} (${person})` : org, id: `${org.toLowerCase()}:${str(me.id)}` };
  },
};
