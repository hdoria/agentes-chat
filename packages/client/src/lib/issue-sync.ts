import type { Actor, Connection, Issue, IssueAuthor, IssueExternal, IssueSync, IssueSyncInput } from "../api/types";

/*
 * The task board mirroring Azure DevOps work items (ADR 0315), as the web and the phone say it: a mirrored card's chip,
 * the task's origin, and the sync's form on the web.
 */

/** The Azure DevOps connector's catalog id. */
export const AZURE_DEVOPS = "azure-devops";
/** Its name, a maker's that no language translates (the mark's label beside it). */
export const AZURE_DEVOPS_NAME = "Azure DevOps";
/** Its mark, as the connectors' icons draw it (`packages/engine/src/connectors/listing.ts`). */
export const AZURE_DEVOPS_MARK = { iconUrl: "/connectors/azuredevops.svg", brandColor: "#0078D7" } as const;

/** The types a sync offers to pick, the default first two (mirror of `ISSUE_SYNC_DEFAULT_TYPES`). */
export const WORK_ITEM_TYPES = ["User Story", "Bug", "Task", "Feature"] as const;
export const DEFAULT_WORK_ITEM_TYPES: readonly string[] = ["User Story", "Bug"];
/** A type's name, an Azure DevOps project's and an area path at most hold this (the server's limits). */
export const SYNC_LIMITS = { type: 128, adoProject: 256, areaPath: 512, types: 10 } as const;

/** The work item's number there: `external.number`, else the part of `external.id` after its organization. */
export function workItemNumber(external: Pick<IssueExternal, "id"> & { number?: string | null }): string {
  if (external.number) return external.number;
  const at = external.id.indexOf(":");
  return at < 0 ? external.id : external.id.slice(at + 1);
}

/** A mirrored card's chip: `AzDO 397903 · Active` (the state when Azure DevOps has one), and where it opens. */
export function externalChip(issue: Pick<Issue, "external">): { text: string; url: string | null } | null {
  const ext = issue.external;
  if (ext?.kind !== "azure_devops") return null;
  const number = `AzDO ${workItemNumber(ext)}`;
  return { text: ext.state ? `${number} · ${ext.state}` : number, url: ext.url };
}

/**
 * Who has the work item in Azure DevOps when no member does: the name its sync read (`source.assignedTo`), shown in
 * place of an assignee. Null once the task has one here, or for a task no sync writes.
 */
export function outsideAssignee(issue: Pick<Issue, "source" | "assignees">): string | null {
  if (issue.source.type !== "sync" || issue.assignees.length > 0) return null;
  return issue.source.assignedTo?.trim() || null;
}

/** Who wrote on a task by name: a sync by its own (`Azure DevOps`), anyone else by the directory's. */
export const authorName = (author: IssueAuthor, nameOf: (who: Actor) => string) =>
  author.type === "sync" ? author.label : nameOf(author);

/** The workspace's Azure DevOps accounts a sync can read with: live, the team's (a person's own is refused). */
export const syncConnections = (connections: Connection[] | undefined) =>
  (connections ?? []).filter((c) => c.connector === AZURE_DEVOPS && !c.revokedAt && !c.ownerUserId);

/** A board project's sync, when it has one. */
export const syncOfProject = (syncs: IssueSync[] | undefined, projectId: string) =>
  syncs?.find((s) => s.project.id === projectId) ?? null;

/** What the sync's form holds while it is filled in. */
export interface SyncDraft {
  connectionId: string;
  adoProject: string;
  areaPath: string;
  iterations: IssueSync["iterations"];
  types: string[];
  /** Empty: the whole workspace sees its tasks. */
  channelId: string;
}

/** The form's start: the sync as it is, or a new one on the first account with the default types. */
export function syncDraft(sync: IssueSync | null, connections: Pick<Connection, "id">[]): SyncDraft {
  if (sync)
    return {
      connectionId: sync.connection.id,
      adoProject: sync.adoProject,
      areaPath: sync.areaPath ?? "",
      iterations: sync.iterations,
      types: [...sync.types],
      channelId: sync.channelId ?? "",
    };
  return {
    connectionId: connections[0]?.id ?? "",
    adoProject: "",
    areaPath: "",
    iterations: "current_next",
    types: [...DEFAULT_WORK_ITEM_TYPES],
    channelId: "",
  };
}

/** The types the form offers: the four usual ones, then any other the sync already reads (a process's own). */
export const typeChoices = (draft: Pick<SyncDraft, "types">) => [
  ...WORK_ITEM_TYPES,
  ...draft.types.filter((t) => !(WORK_ITEM_TYPES as readonly string[]).includes(t)),
];

/** A type picked or put back, in the order the form shows them; the last one stays. */
export function toggleType(types: string[], type: string, on: boolean): string[] {
  if (on) return types.includes(type) ? types : [...types, type];
  const left = types.filter((t) => t !== type);
  return left.length > 0 ? left : types;
}

/** What keeps the form from saving: no account, no project's name, no type. Null when it can. */
export function syncDraftProblem(draft: SyncDraft): "connection" | "adoProject" | "types" | null {
  if (!draft.connectionId) return "connection";
  if (!draft.adoProject.trim()) return "adoProject";
  if (draft.types.length === 0) return "types";
  return null;
}

/** The form as the server takes it, for the board project it syncs. */
export const syncInputOf = (projectId: string, draft: SyncDraft): IssueSyncInput => ({
  projectId,
  connectionId: draft.connectionId,
  adoProject: draft.adoProject.trim(),
  areaPath: draft.areaPath.trim() || null,
  iterations: draft.iterations,
  types: draft.types,
  channelId: draft.channelId || null,
});

/** Only what changed, for an existing sync: nothing when the form is as it was. */
export function syncPatchOf(sync: IssueSync, draft: SyncDraft): Partial<IssueSyncInput> {
  const next = syncInputOf(sync.project.id, draft);
  const patch: Partial<IssueSyncInput> = {};
  if (next.connectionId !== sync.connection.id) patch.connectionId = next.connectionId;
  if (next.adoProject !== sync.adoProject) patch.adoProject = next.adoProject;
  if ((next.areaPath ?? null) !== sync.areaPath) patch.areaPath = next.areaPath ?? null;
  if (next.iterations !== sync.iterations) patch.iterations = next.iterations;
  if (next.types?.join("\n") !== sync.types.join("\n")) patch.types = next.types;
  if ((next.channelId ?? null) !== sync.channelId) patch.channelId = next.channelId ?? null;
  return patch;
}

/** How a sync stands, for its status line: failed, off, waiting for its first run, or synced at a time. */
export type SyncStanding =
  | { kind: "failed"; error: string }
  | { kind: "off" }
  | { kind: "waiting" }
  | { kind: "synced"; at: string };

export function syncStanding(sync: Pick<IssueSync, "active" | "lastError" | "lastSyncedAt">): SyncStanding {
  if (!sync.active) return { kind: "off" };
  if (sync.lastError) return { kind: "failed", error: sync.lastError };
  return sync.lastSyncedAt ? { kind: "synced", at: sync.lastSyncedAt } : { kind: "waiting" };
}
