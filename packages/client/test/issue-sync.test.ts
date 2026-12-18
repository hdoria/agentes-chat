import { describe, expect, test } from "bun:test";
import { ptBR } from "@agenteschat/i18n";
import i18next from "i18next";
import type { AuditRow, Connection, Issue, IssueSync } from "../src/api/types";
import { auditSentence } from "../src/lib/audit";
import {
  authorName,
  externalChip,
  outsideAssignee,
  type SyncDraft,
  syncConnections,
  syncDraft,
  syncDraftProblem,
  syncInputOf,
  syncPatchOf,
  syncStanding,
  toggleType,
  typeChoices,
  workItemNumber,
} from "../src/lib/issue-sync";

const SYNC = "00000000-0000-4000-8000-0000000000aa";
const PROJECT = "00000000-0000-4000-8000-0000000000bb";

const external = (over: Partial<NonNullable<Issue["external"]>> = {}): NonNullable<Issue["external"]> => ({
  kind: "azure_devops",
  id: "fabrikam:397903",
  number: "397903",
  url: "https://dev.azure.com/fabrikam/Fiber/_workitems/edit/397903",
  state: "Active",
  syncId: SYNC,
  syncedAt: "2026-12-17T12:00:00Z",
  ...over,
});

const connection = (over: Partial<Connection>): Connection => ({
  id: "c",
  connector: "azure-devops",
  label: "Azure DevOps",
  serverUrl: "https://dev.azure.com/fabrikam",
  authType: "api_key",
  accountLabel: null,
  tokenExpiresAt: null,
  createdAt: "2026-12-01T00:00:00Z",
  revokedAt: null,
  ...over,
});

const sync = (over: Partial<IssueSync> = {}): IssueSync => ({
  id: SYNC,
  project: { id: PROJECT, name: "Clínica Teo", color: "teal", archived: false },
  connection: { id: "c1", label: "Azure DevOps", account: null, status: "active" },
  adoProject: "Fabrikam Fiber",
  areaPath: null,
  iterations: "current_next",
  types: ["User Story", "Bug"],
  channelId: null,
  active: true,
  lastSyncedAt: "2026-12-17T12:00:00Z",
  lastError: null,
  createdAt: "2026-12-17T11:00:00Z",
  updatedAt: "2026-12-17T11:00:00Z",
  ...over,
});

describe("a mirrored task (ADR 0315)", () => {
  test("its chip: AzDO, the work item's number and its state there, and where it opens", () => {
    expect(externalChip({ external: external() })).toEqual({
      text: "AzDO 397903 · Active",
      url: "https://dev.azure.com/fabrikam/Fiber/_workitems/edit/397903",
    });
    expect(externalChip({ external: external({ state: null, url: null }) })).toEqual({
      text: "AzDO 397903",
      url: null,
    });
    // Nothing mirrored, or an older server that sends no `external`.
    expect(externalChip({ external: null })).toBeNull();
    expect(externalChip({})).toBeNull();
  });

  test("the number: the server's, else what follows the organization in its id", () => {
    expect(workItemNumber({ id: "fabrikam:12", number: "12" })).toBe("12");
    expect(workItemNumber({ id: "fabrikam:12" })).toBe("12");
    expect(workItemNumber({ id: "12" })).toBe("12");
  });

  test("who has it there shows only while no member has it here", () => {
    const source = { type: "sync", syncId: SYNC, kind: "azure_devops", assignedTo: "Dana Example" } as const;
    expect(outsideAssignee({ source, assignees: [] })).toBe("Dana Example");
    expect(outsideAssignee({ source, assignees: [{ type: "person", id: "u1" }] })).toBeNull();
    expect(outsideAssignee({ source: { ...source, assignedTo: " " }, assignees: [] })).toBeNull();
    expect(outsideAssignee({ source: { type: "manual" }, assignees: [] })).toBeNull();
  });

  test("a sync writes by its own name, anyone else by the directory's", () => {
    const nameOf = () => "Ada";
    expect(authorName({ type: "sync", id: SYNC, label: "Azure DevOps" }, nameOf)).toBe("Azure DevOps");
    expect(authorName({ type: "agent", id: "a1" }, nameOf)).toBe("Ada");
  });
});

describe("a project's sync form", () => {
  test("its accounts: the team's live Azure DevOps ones, never a person's own, a removed one or another app", () => {
    const all = [
      connection({ id: "team" }),
      connection({ id: "mine", ownerUserId: "u1" }),
      connection({ id: "gone", revokedAt: "2026-12-02T00:00:00Z" }),
      connection({ id: "gh", connector: "github" }),
    ];
    expect(syncConnections(all).map((c) => c.id)).toEqual(["team"]);
    expect(syncConnections(undefined)).toEqual([]);
  });

  test("a new one starts on the first account, the current and next sprint, User Story and Bug, every reader", () => {
    expect(syncDraft(null, [{ id: "c1" }, { id: "c2" }])).toEqual({
      connectionId: "c1",
      adoProject: "",
      areaPath: "",
      iterations: "current_next",
      types: ["User Story", "Bug"],
      channelId: "",
    });
    expect(syncDraft(null, []).connectionId).toBe("");
  });

  test("what keeps it from saving, in the order the form asks", () => {
    const ok: SyncDraft = { ...syncDraft(null, [{ id: "c1" }]), adoProject: "Fiber" };
    expect(syncDraftProblem(ok)).toBeNull();
    expect(syncDraftProblem({ ...ok, connectionId: "" })).toBe("connection");
    expect(syncDraftProblem({ ...ok, adoProject: "   " })).toBe("adoProject");
    expect(syncDraftProblem({ ...ok, types: [] })).toBe("types");
  });

  test("a type is picked or put back, the last one stays, and a process's own type keeps its box", () => {
    expect(toggleType(["Bug"], "Task", true)).toEqual(["Bug", "Task"]);
    expect(toggleType(["Bug", "Task"], "Task", true)).toEqual(["Bug", "Task"]);
    expect(toggleType(["Bug", "Task"], "Bug", false)).toEqual(["Task"]);
    expect(toggleType(["Bug"], "Bug", false)).toEqual(["Bug"]);
    expect(typeChoices({ types: ["Bug", "Epic"] })).toEqual(["User Story", "Bug", "Task", "Feature", "Epic"]);
  });

  test("as the server takes it: trimmed, an empty area and every reader as null", () => {
    const draft: SyncDraft = {
      connectionId: "c1",
      adoProject: "  Fabrikam Fiber ",
      areaPath: "  ",
      iterations: "all_open",
      types: ["Bug"],
      channelId: "",
    };
    expect(syncInputOf(PROJECT, draft)).toEqual({
      projectId: PROJECT,
      connectionId: "c1",
      adoProject: "Fabrikam Fiber",
      areaPath: null,
      iterations: "all_open",
      types: ["Bug"],
      channelId: null,
    });
  });

  test("an existing one sends only what changed", () => {
    const s = sync();
    const same = syncDraft(s, []);
    expect(syncPatchOf(s, same)).toEqual({});
    expect(syncPatchOf(s, { ...same, areaPath: "Fiber\\Web", types: ["Bug"], channelId: "ch1" })).toEqual({
      areaPath: "Fiber\\Web",
      types: ["Bug"],
      channelId: "ch1",
    });
    expect(
      syncPatchOf(sync({ areaPath: "Fiber" }), { ...syncDraft(sync({ areaPath: "Fiber" }), []), areaPath: "" }),
    ).toEqual({ areaPath: null });
  });

  test("how it stands: off first, then why it failed, then its last run or none yet", () => {
    expect(syncStanding(sync({ active: false, lastError: "401" }))).toEqual({ kind: "off" });
    expect(syncStanding(sync({ lastError: "401" }))).toEqual({ kind: "failed", error: "401" });
    expect(syncStanding(sync({ lastSyncedAt: null }))).toEqual({ kind: "waiting" });
    expect(syncStanding(sync())).toEqual({ kind: "synced", at: "2026-12-17T12:00:00Z" });
  });
});

describe("a sync in the audit log", () => {
  test("made, changed and removed, in the person's words", async () => {
    const i18n = i18next.createInstance();
    await i18n.init({
      lng: "pt-BR",
      resources: { "pt-BR": { translation: ptBR } },
      interpolation: { escapeValue: false },
    });
    const row = (action: string): AuditRow => ({
      id: "a1",
      at: "2026-12-17T12:00:00Z",
      actor: { type: "person", id: "u1", name: "Bia" },
      action,
      target: { type: "issue_sync", id: SYNC },
      details: {},
      runId: null,
      channelId: null,
      channel: null,
      onBehalfOf: null,
      outcome: null,
      approval: null,
      secret: null,
    });
    expect(auditSentence(i18n.t, row("issue_sync.created"), "pt-BR").text).toBe(
      "criou uma sincronização com o Azure DevOps",
    );
    expect(auditSentence(i18n.t, row("issue_sync.updated"), "pt-BR").text).toBe(
      "alterou uma sincronização com o Azure DevOps",
    );
    expect(auditSentence(i18n.t, row("issue_sync.deleted"), "pt-BR").text).toBe(
      "apagou uma sincronização com o Azure DevOps",
    );
  });
});
