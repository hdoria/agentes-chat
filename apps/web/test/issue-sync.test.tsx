import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type { ApiClient, Issue, IssueActivity, IssueSync, IssueSyncInput } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

const click = (el: Element) => act(async () => fireEvent.click(el));
const type = (el: Element, value: string) => act(async () => fireEvent.change(el, { target: { value } }));
const key = async (el: HTMLElement, k: string) => {
  el.focus();
  await act(async () => {
    fireEvent.keyDown(el, { key: k });
    fireEvent.keyUp(el, { key: k });
  });
  await settle(3);
};
const cardOf = (n: number) => document.querySelector<HTMLElement>(`[data-card="${n}"]`) as HTMLElement;

const SYNC_ID = "00000000-0000-4000-8000-0000000000aa";
const ITEM_URL = "https://dev.azure.com/fabrikam/Fiber/_workitems/edit/397903";

/** Task #131 as a sync writes it (ADR 0315): its work item, Azure DevOps as its author, its assignee there no member. */
function mirrored(api: ApiClient, synced = true) {
  const mirror = (i: Issue): Issue =>
    i.number !== 131
      ? i
      : {
          ...i,
          assignees: [],
          createdBy: { type: "sync", id: SYNC_ID, label: "Azure DevOps" },
          source: { type: "sync", syncId: SYNC_ID, kind: "azure_devops", assignedTo: "Dana Example" },
          external: {
            kind: "azure_devops",
            id: "fabrikam:397903",
            number: "397903",
            url: ITEM_URL,
            state: "Active",
            syncId: synced ? SYNC_ID : null,
            syncedAt: synced ? new Date(Date.now() - 3 * 60_000).toISOString() : null,
          },
        };
  const list = api.issues.list.bind(api.issues);
  const get = api.issues.get.bind(api.issues);
  const activity = api.issues.activity.bind(api.issues);
  api.issues.list = async (...args) => (await list(...args)).map(mirror);
  api.issues.get = async (...args) => mirror(await get(...args));
  api.issues.activity = async (orgId, id) => {
    const rows = await activity(orgId, id);
    const event: IssueActivity = {
      id: "00000000-0000-4000-8000-0000000000bb",
      kind: "event",
      author: { type: "sync", id: SYNC_ID, label: "Azure DevOps" },
      text: "changed the status",
      event: "status_changed",
      createdAt: new Date(Date.now() - 60_000).toISOString(),
    } as IssueActivity;
    return [...rows, event];
  };
  return api;
}

/** A project's sync as the server returns it. */
const syncOf = (projectId: string, over: Partial<IssueSync> = {}): IssueSync => ({
  id: SYNC_ID,
  project: { id: projectId, name: "Clínica Teo", color: "teal", archived: false },
  connection: { id: "conn-ado", label: "Azure DevOps", account: "fabrikam (Ana)", status: "active" },
  adoProject: "Fabrikam Fiber",
  areaPath: null,
  iterations: "current_next",
  types: ["User Story", "Bug"],
  channelId: null,
  active: true,
  lastSyncedAt: new Date(Date.now() - 2 * 60_000).toISOString(),
  lastError: null,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  ...over,
});

/** A workspace with one project, an Azure DevOps account of the team's, and the sync calls recorded. */
async function withProject({ account = true, sync }: { account?: boolean; sync?: Partial<IssueSync> } = {}) {
  const state = seedState();
  if (account)
    state.connections.push({
      id: "conn-ado",
      connector: "azure-devops",
      label: "Azure DevOps",
      serverUrl: "https://dev.azure.com/fabrikam",
      authType: "api_key",
      accountLabel: "fabrikam (Ana)",
      tokenExpiresAt: null,
      createdAt: new Date().toISOString(),
      revokedAt: null,
    });
  const api = createFakeApi(state);
  const project = await api.issues.createProject(ORG_ID, { name: "Clínica Teo", color: "teal" });
  const calls: { type: string; input?: unknown }[] = [];
  let current: IssueSync | null = sync ? syncOf(project.id, sync) : null;
  api.issues.syncs = async () => (current ? [current] : []);
  api.issues.createSync = async (_orgId, input: IssueSyncInput) => {
    calls.push({ type: "create", input });
    current = syncOf(project.id, { ...input, areaPath: input.areaPath ?? null, channelId: input.channelId ?? null });
    return current;
  };
  api.issues.updateSync = async (_orgId, _id, patch) => {
    calls.push({ type: "update", input: patch });
    current = current && { ...current, ...patch, areaPath: patch.areaPath ?? current.areaPath };
    return current as IssueSync;
  };
  api.issues.runSync = async () => {
    calls.push({ type: "run" });
    return current as IssueSync;
  };
  api.issues.deleteSync = async () => {
    calls.push({ type: "delete" });
    current = null;
  };
  return { state, api, project, calls };
}

const openSync = async () => {
  await key(screen().getByRole("button", { name: "Mais opções" }), "Enter");
  await click(within(screen().getByRole("menu")).getByRole("menuitem", { name: "Sincronizar com Azure DevOps" }));
  await settle(6);
  return screen().getByRole("dialog", { name: "Sincronizar Clínica Teo com o Azure DevOps" });
};

describe("Tarefas mirroring Azure DevOps (ADR 0315)", () => {
  test("a mirrored card says its work item and state, and opens it there in a new tab, never the card", async () => {
    const api = mirrored(createFakeApi(seedState()));
    const { router } = await renderApp(`/org/${ORG_ID}/issues`, { api });
    await settle(8);
    const chip = within(cardOf(131)).getByRole("button", { name: "Abrir o work item 397903 no Azure DevOps" });
    expect(chip.textContent).toBe("AzDO 397903 · Active");
    expect(chip.closest(".ac-factline__fact")?.querySelector(".connector-icon")).toBeTruthy();
    const opened: unknown[][] = [];
    const realOpen = window.open;
    window.open = ((...args: unknown[]) => {
      opened.push(args);
      return null;
    }) as typeof window.open;
    try {
      await click(chip);
      await settle(3);
    } finally {
      window.open = realOpen;
    }
    // happy-dom follows the card's own link while the click bubbles past it, before React's handler cancels it (a
    // browser follows a link only after the click has gone round): only the new tab is ours.
    expect(opened.filter((args) => args[1] === "_blank")).toEqual([[ITEM_URL, "_blank", "noopener,noreferrer"]]);
    expect((router.state.location.search as { open?: string }).open).toBeUndefined();
    // A task no sync writes has no chip.
    expect(within(cardOf(130)).queryByRole("button", { name: /Azure DevOps/ })).toBeNull();
  });

  test("a mirrored task's page: its work item linked, its state, its last sync, who has it there, what comes from there", async () => {
    await renderApp(`/org/${ORG_ID}/issues/131`, { api: mirrored(createFakeApi(seedState())) });
    await settle(8);
    const line = document.querySelector(".issue-mirror") as HTMLElement;
    expect(line.textContent).toContain("Espelha o work item 397903 do Azure DevOps");
    expect(line.textContent).toContain("· Active · Última sincronização: há 3 min · Com Dana Example no Azure DevOps");
    const link = within(line).getByRole("link", { name: "work item 397903" });
    expect(link.getAttribute("href")).toBe(ITEM_URL);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(line.textContent).toContain("vêm do Azure DevOps. Uma mudança aqui vale até o work item mudar lá.");
    expect(document.querySelector(".issue-details__head")?.textContent).toContain("criada por Azure DevOps");
    // Its history names the sync, with Azure DevOps' mark.
    await act(async () => fireEvent.mouseDown(screen().getByRole("tab", { name: "Histórico" }), { button: 0 }));
    await settle(3);
    const row = [...document.querySelectorAll<HTMLElement>(".issue-event")].find(
      (r) => r.querySelector(".issue-event__who")?.textContent === "Azure DevOps",
    );
    expect(row?.querySelector(".connector-icon")).toBeTruthy();
  });

  test("a task whose sync was removed says where it came from, and nothing about what Azure DevOps writes", async () => {
    await renderApp(`/org/${ORG_ID}/issues/131`, { api: mirrored(createFakeApi(seedState()), false) });
    await settle(8);
    const line = document.querySelector(".issue-mirror") as HTMLElement;
    expect(line.textContent).toContain("Veio do work item 397903 do Azure DevOps, não é mais sincronizada · Active");
    expect(line.textContent).not.toContain("Última sincronização");
    expect(line.textContent).not.toContain("vêm do Azure DevOps");
  });

  test("with no Azure DevOps account of the team, the project's sync offers to connect one", async () => {
    const { api, project } = await withProject({ account: false });
    await renderApp(`/org/${ORG_ID}/issues?project=${project.id}`, { api });
    await settle(8);
    const dialog = await openSync();
    expect(dialog.textContent).toContain("Nenhuma conta do Azure DevOps está conectada para o time ainda.");
    expect(within(dialog).getByRole("link", { name: "Conectar o Azure DevOps" })).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Começar a sincronizar" })).toBeNull();
  });

  test("making a sync: the account, the project's name (required), the default sprints and types, every reader", async () => {
    const { api, project, calls } = await withProject();
    await renderApp(`/org/${ORG_ID}/issues?project=${project.id}`, { api });
    await settle(8);
    const dialog = await openSync();
    const boxes = within(dialog).getAllByRole("checkbox");
    expect(boxes.map((b) => b.closest("label")?.textContent)).toEqual(["User Story", "Bug", "Task", "Feature"]);
    expect(boxes.map((b) => b.getAttribute("aria-checked"))).toEqual(["true", "true", "false", "false"]);
    await click(within(dialog).getByRole("button", { name: "Começar a sincronizar" }));
    await settle(3);
    expect(dialog.textContent).toContain("Diga o nome do projeto no Azure DevOps.");
    expect(calls).toEqual([]);
    await type(within(dialog).getByLabelText("Projeto no Azure DevOps"), "  Fabrikam Fiber ");
    await type(within(dialog).getByLabelText("Caminho de área (opcional)"), "Fabrikam Fiber\\Web");
    await click(boxes[2] as HTMLElement);
    await click(within(dialog).getByRole("radio", { name: "Todo work item aberto" }));
    await click(within(dialog).getByRole("button", { name: "Começar a sincronizar" }));
    await settle(8);
    expect(calls).toEqual([
      {
        type: "create",
        input: {
          projectId: project.id,
          connectionId: "conn-ado",
          adoProject: "Fabrikam Fiber",
          areaPath: "Fabrikam Fiber\\Web",
          iterations: "all_open",
          types: ["User Story", "Bug", "Task"],
          channelId: null,
        },
      },
    ]);
    expect(screen().queryByRole("dialog", { name: /Sincronizar Clínica Teo/ })).toBeNull();
    // The board says it is synced now, for everyone.
    expect(document.querySelector(".ac-pagehead__count")?.textContent).toContain("Sincronizado com o Azure DevOps");
  });

  test("the last type stays picked: a sync reads at least one", async () => {
    const { api, project } = await withProject({ sync: { types: ["Bug"] } });
    await renderApp(`/org/${ORG_ID}/issues?project=${project.id}`, { api });
    await settle(8);
    const dialog = await openSync();
    const bug = within(dialog).getByRole("checkbox", { name: "Bug" });
    await click(bug);
    expect(bug.getAttribute("aria-checked")).toBe("true");
  });

  test("an existing sync: why it failed, its switch, Sync now, and Remove that keeps the tasks", async () => {
    const { api, project, calls } = await withProject({ sync: { lastError: "Azure DevOps refused the token (401)" } });
    await renderApp(`/org/${ORG_ID}/issues?project=${project.id}`, { api });
    await settle(8);
    expect(document.querySelector(".issues-synccount")?.textContent).toContain(
      "Falha na sincronização com o Azure DevOps",
    );
    const dialog = await openSync();
    expect(within(dialog).getByRole("alert").textContent).toBe(
      "A última sincronização falhou: Azure DevOps refused the token (401)",
    );
    expect((within(dialog).getByLabelText("Projeto no Azure DevOps") as HTMLInputElement).value).toBe("Fabrikam Fiber");
    await click(within(dialog).getByRole("button", { name: "Sincronizar agora" }));
    await settle(4);
    expect(calls).toEqual([{ type: "run" }]);
    await click(within(dialog).getByRole("switch", { name: "Manter sincronizado" }));
    await settle(4);
    expect(calls.at(-1)).toEqual({ type: "update", input: { active: false } });
    // Saving with nothing changed sends nothing.
    await click(within(dialog).getByRole("button", { name: "Salvar" }));
    await settle(4);
    expect(calls).toHaveLength(2);

    await openSync();
    await click(screen().getByRole("button", { name: "Remover sincronização" }));
    await settle(3);
    const confirm = screen().getByRole("dialog", { name: "Parar de sincronizar Clínica Teo?" });
    expect(confirm.textContent).toContain("As tarefas ficam no quadro como tarefas comuns");
    await click(within(confirm).getByRole("button", { name: "Remover sincronização" }));
    await settle(8);
    expect(calls.at(-1)).toEqual({ type: "delete" });
    expect(document.querySelector(".issues-synccount")).toBeNull();
  });

  test("who can't manage apps sees how the sync stands, and no way to change it", async () => {
    const { state, api, project } = await withProject({ sync: {} });
    const org = state.me?.organizations[0];
    if (org) org.permissions = ["read", "post"];
    await renderApp(`/org/${ORG_ID}/issues?project=${project.id}`, { api });
    await settle(8);
    const count = document.querySelector(".issues-synccount") as HTMLElement;
    expect(count.textContent).toContain("Sincronizado com o Azure DevOps");
    expect(within(count).queryByRole("button")).toBeNull();
    await key(screen().getByRole("button", { name: "Mais opções" }), "Enter");
    expect(
      within(screen().getByRole("menu"))
        .getAllByRole("menuitem")
        .map((m) => m.textContent),
    ).not.toContain("Sincronizar com Azure DevOps");
  });
});
