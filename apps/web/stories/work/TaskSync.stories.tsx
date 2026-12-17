import type { ApiClient, Issue, IssueSync } from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { NOW, ORG_ID, screen } from "../app";
import { dialogOpen, onPage, openMenu, press } from "../plays";

/** A board project mirroring Azure DevOps work items (ADR 0315): its cards, its count, its setup, a mirrored task. */
const meta = {
  title: "Web/Work/Tasks synced with Azure DevOps",
  parameters: {
    covers: { route: "/org/$orgId/issues/", files: ["pages/IssueSync.tsx"] },
  },
} satisfies Meta;
export default meta;

const PROJECT = "00000000-0000-4000-8000-00000000c11a";
const SYNC = "00000000-0000-4000-8000-00000000c11b";
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const board = `/org/${ORG_ID}/issues?project=${PROJECT}`;

const sync = (over: Partial<IssueSync> = {}): IssueSync => ({
  id: SYNC,
  project: { id: PROJECT, name: "Clínica Teo", color: "teal", archived: false },
  connection: { id: "conn-ado", label: "Azure DevOps", account: "fabrikam (Ana)", status: "active" },
  adoProject: "Fabrikam Fiber",
  areaPath: "Fabrikam Fiber\\Web",
  iterations: "current_next",
  types: ["User Story", "Bug"],
  channelId: null,
  active: true,
  lastSyncedAt: ago(3),
  lastError: null,
  createdAt: ago(60 * 24),
  updatedAt: ago(60 * 24),
  ...over,
});

/** Tasks 131, 129 and 128 mirror work items; 131's assignee there is no member here. */
const mirror = (i: Issue): Issue => {
  const at = [131, 129, 128].indexOf(i.number);
  if (at < 0) return i;
  const number = String(397903 + at);
  return {
    ...i,
    project: { id: PROJECT, name: "Clínica Teo", color: "teal", archived: false },
    ...(at === 0
      ? {
          assignees: [],
          source: { type: "sync", syncId: SYNC, kind: "azure_devops", assignedTo: "Dana Example" } as const,
        }
      : {}),
    external: {
      kind: "azure_devops",
      id: `fabrikam:${number}`,
      number,
      url: `https://dev.azure.com/fabrikam/Fiber/_workitems/edit/${number}`,
      state: ["Active", "New", "Resolved"][at] ?? null,
      syncId: SYNC,
      syncedAt: ago(3),
    },
  };
};

/** The project, its sync (or none) and a team's Azure DevOps account on the fake server. */
const synced =
  (current: IssueSync | null, account = true) =>
  (api: ApiClient) => {
    const list = api.issues.list;
    const get = api.issues.get;
    const connections = api.connectors.list;
    api.issues.projects = async () => ({
      projects: [{ id: PROJECT, name: "Clínica Teo", color: "teal", archived: false, open: 3 }],
      unfiled: 4,
    });
    api.issues.list = async (orgId, filters) =>
      (await list(orgId, { ...filters, projectId: undefined }))
        .map(mirror)
        .filter((i) => !filters?.projectId || i.project?.id === PROJECT);
    api.issues.get = async (orgId, n) => mirror(await get(orgId, n));
    api.issues.syncs = async () => (current ? [current] : []);
    api.connectors.list = async (orgId, options) => [
      ...(await connections(orgId, options)),
      ...(account
        ? [
            {
              id: "conn-ado",
              connector: "azure-devops",
              label: "Azure DevOps",
              serverUrl: "https://dev.azure.com/fabrikam",
              authType: "api_key",
              accountLabel: "fabrikam (Ana)",
              tokenExpiresAt: null,
              createdAt: ago(60 * 24 * 3),
              revokedAt: null,
            },
          ]
        : []),
    ];
  };

/** The synced project's board: each mirrored card's `AzDO 397903 · Active`, "Synced with Azure DevOps" in its counts. */
export const SyncedBoard: StoryObj = screen(board, {
  prepare: synced(sync()),
  play: async () => {
    await onPage(".issues-synccount");
  },
});

/** Its last run failed: the count says so in the attention tone. */
export const SyncFailedBoard: StoryObj = screen(board, {
  prepare: synced(sync({ lastError: "Azure DevOps refused the token (401)." })),
  play: async () => {
    await onPage(".issues-synccount[data-tone=warn]");
  },
});

const openSync = async () => {
  await openMenu("More options");
  await press("Sync with Azure DevOps", "menuitem");
  await dialogOpen(/Sync Clínica Teo with Azure DevOps/);
};

/** "Sync with Azure DevOps" on a project with none yet: the account, the project, the area, sprints, types, readers. */
export const NewSyncDialog: StoryObj = screen(board, { prepare: synced(null), play: openSync });

/** No Azure DevOps account of the team's: a line to connect one in the app store. */
export const NewSyncNoAccount: StoryObj = screen(board, { prepare: synced(null, false), play: openSync });

/** An existing sync whose last run failed: why, its switch, Sync now and Remove over its settings. */
export const SyncDialogFailed: StoryObj = screen(board, {
  prepare: synced(sync({ lastError: "Azure DevOps refused the token (401)." })),
  play: openSync,
});

/** A mirrored task's page: the work item linked, its state, its last sync, who has it there, what comes from there. */
export const MirroredTask: StoryObj = {
  ...screen(`/org/${ORG_ID}/issues/131`, {
    prepare: synced(sync()),
    play: async () => {
      await onPage(".issue-mirror");
    },
  }),
  parameters: {
    layout: "fullscreen",
    covers: { route: "/org/$orgId/issues/$number", files: ["pages/IssueSync.tsx"] },
  },
};
