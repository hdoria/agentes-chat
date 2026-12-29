import { afterEach, describe, expect, test } from "bun:test";
import { schema } from "@agenteschat/db";
import { systemText } from "@agenteschat/providers";
import {
  type ArtifactActor,
  addChannelMember,
  agentSearchChannels,
  askWidgetChange,
  createArtifact,
  createChannel,
  createDashboard,
  createDashboardToolSource,
  createIssue,
  createWikiPage,
  type DashboardDeps,
  drainOutbox,
  type FileAccessInput,
  getArtifact,
  getWidget,
  insertWidget,
  listArtifacts,
  moveToSharedDrive,
  NotFoundError,
  openDm,
  openTaskConversation,
  postPersonMessage,
  type RoutineTarget,
  removeChannelMember,
  setFileAccess,
  shareDashboard,
  syncWidgetRoutine,
  takeOverRoutine,
  updateRoutine,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";
import { agentRunRow, channelRoutine, fire, routineDeps } from "./routine-fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
});

// A routine's run reads the files of the conversation it reports to, since whoever reads its report reads them already
// (ADR 0053 §2, amended 2026-12-19). These hold the other half: nobody else gets them through a routine.

const PRIVATE = "Payroll notes";

async function dmFile(userId: string) {
  const dm = await openDm(f.db, userId, f.org.id, { agentId: f.agent.id });
  const file = await createArtifact(f.artifactDeps, { type: "person", userId }, f.org.id, {
    title: PRIVATE,
    channelId: dm.id,
    content: { kind: "document", markdown: `# ${PRIVATE}` },
  });
  return { dm, file };
}

/** One firing of a routine, as the actor its run is. */
async function firing(routineId: string) {
  const run = await agentRunRow(f, (await fire(f, routineId, new Date())).agentRunId);
  return { type: "agent", agentId: run.agentId, channelId: run.channelId, runId: run.id } satisfies ArtifactActor;
}

const listed = async (actor: ArtifactActor) => (await listArtifacts(f.db, actor, f.org.id)).map((a) => a.id);
const reach = (actor: { channelId: string; runId: string }) =>
  agentSearchChannels(f.db, f.org.id, f.agent.id, actor.channelId, actor.runId);
const refused = (actor: ArtifactActor, id: string) =>
  expect(getArtifact(f.artifactDeps, actor, f.org.id, id)).rejects.toBeInstanceOf(NotFoundError);

test("a DM routine's run reads its creator's DM and the files there; one that reports elsewhere, neither", async () => {
  f = await setup();
  const { dm, file } = await dmFile(f.owner.id);
  const toDm = await firing((await channelRoutine(f, { target: { type: "dm" } })).id);
  expect(await reach(toDm)).toContain(dm.id);
  expect(await listed(toDm)).toContain(file.id);

  const toGeneral = await firing((await channelRoutine(f)).id);
  expect(await reach(toGeneral)).not.toContain(dm.id);
  expect(await listed(toGeneral)).not.toContain(file.id);
  await refused(toGeneral, file.id);
});

describe("a run keeps the conversation it was fired to report to", () => {
  test("its routine now reports to a DM: the run at work in a channel doesn't read that DM", async () => {
    f = await setup();
    const { dm, file } = await dmFile(f.owner.id);
    const routine = await channelRoutine(f);
    const run = await firing(routine.id);
    await updateRoutine(routineDeps(f), f.owner.id, f.org.id, routine.id, { target: { type: "dm" } });
    expect(await reach(run)).toContain(f.general.id);
    expect(await reach(run)).not.toContain(dm.id);
    expect(await listed(run)).not.toContain(file.id);
    await refused(run, file.id);
  });

  test("someone took the routine over: the run at work, which follows them now, reads neither one's DM", async () => {
    f = await setup();
    const admin = await addMember(f.db, f.org.id, "admin", "adm");
    const mine = await dmFile(f.owner.id);
    const theirs = await dmFile(admin.id);
    const routine = await channelRoutine(f, { target: { type: "dm" } });
    const run = await firing(routine.id);
    await takeOverRoutine(routineDeps(f), admin.id, f.org.id, routine.id);
    for (const { dm, file } of [mine, theirs]) {
      expect(await reach(run)).not.toContain(dm.id);
      expect(await listed(run)).not.toContain(file.id);
      await refused(run, file.id);
    }
  });

  test("someone who reads the private channel too took it over: the run at work still reads it", async () => {
    f = await setup();
    const admin = await addMember(f.db, f.org.id, "admin", "adm");
    const room = await createChannel(f.db, f.owner.id, f.org.id, { name: "vendas", visibility: "private" });
    await addChannelMember(f.db, f.owner.id, f.org.id, room.id, { agentId: f.agent.id });
    await addChannelMember(f.db, f.owner.id, f.org.id, room.id, { userId: admin.id });
    const routine = await channelRoutine(f, { target: { type: "channel", channelId: room.id } });
    const run = await firing(routine.id);
    await takeOverRoutine(routineDeps(f), admin.id, f.org.id, routine.id);
    expect(await reach(run)).toContain(room.id);
  });
});

// Each firing starts its own conversation in the routine's room: what an earlier one read never comes along, its record
// does.
describe("a run's record stays with the place and the person it was written for", () => {
  const RECORD = "record of the first run";
  /** Runs a DM routine, applies `change`, runs it again: whether that run got the record, and what the first read. */
  async function handedOver(
    change: (routineId: string, adminId: string) => Promise<unknown>,
    options: { shared?: boolean; afterFiring?: boolean } = {},
  ) {
    let turn = 0;
    let fileId = "";
    f = await setup({
      handOff: true,
      artifactTools: true,
      reply: () => {
        turn += 1;
        if (turn === 1) return { chunks: [], toolUses: [{ name: "read_artifact", input: { artifact_id: fileId } }] };
        return { chunks: [turn === 2 ? RECORD : "nothing new"] };
      },
    });
    fileId = (await dmFile(f.owner.id)).file.id;
    const admin = await addMember(f.db, f.org.id, "admin", "adm");
    let target: RoutineTarget = { type: "dm" };
    if (options.shared) {
      const room = await createChannel(f.db, f.owner.id, f.org.id, { name: "vendas", visibility: "private" });
      await addChannelMember(f.db, f.owner.id, f.org.id, room.id, { agentId: f.agent.id });
      await addChannelMember(f.db, f.owner.id, f.org.id, room.id, { userId: admin.id });
      target = { type: "channel", channelId: room.id };
      fileId = (
        await createArtifact(f.artifactDeps, { type: "person", userId: f.owner.id }, f.org.id, {
          title: PRIVATE,
          channelId: room.id,
          content: { kind: "document", markdown: `# ${PRIVATE}` },
        })
      ).id;
    }
    const routine = await channelRoutine(f, { target });
    await fire(f, routine.id, new Date());
    await drainOutbox(f.db, f.handlers);
    if (!options.afterFiring) await change(routine.id, admin.id);
    await drainOutbox(f.db, f.handlers);
    const before = f.provider.calls.length;
    await fire(f, routine.id, new Date(Date.now() + 60_000));
    if (options.afterFiring) await change(routine.id, admin.id);
    await drainOutbox(f.db, f.handlers);
    const request = f.provider.calls[before]?.request;
    if (!request) throw new Error("the second run never started");
    const prompt = `${systemText(request.system ?? "")}\n${JSON.stringify(request.messages)}`;
    return { record: prompt.includes(RECORD), read: prompt.includes(PRIVATE) };
  }

  test("nothing changed: the next run compares with it", async () => {
    expect(await handedOver(async () => {})).toEqual({ record: true, read: false });
  });

  test("the routine reports somewhere else now: the next run starts without it", async () => {
    const toGeneral = (id: string) =>
      updateRoutine(routineDeps(f), f.owner.id, f.org.id, id, { target: { type: "channel", channelId: f.general.id } });
    expect(await handedOver(toGeneral)).toEqual({ record: false, read: false });
  });

  test("it reports in a thread of the same DM now: the next run starts without it", async () => {
    const toThread = async (id: string) => {
      const dm = await openDm(f.db, f.owner.id, f.org.id, { agentId: f.agent.id });
      const deps = { db: f.db, pubsub: f.pubsub };
      const root = await postPersonMessage(deps, f.owner.id, f.org.id, dm.id, { body: "Another matter" });
      const target = { type: "conversation", channelId: dm.id, threadId: root.id } as const;
      return updateRoutine(routineDeps(f), f.owner.id, f.org.id, id, { target });
    };
    expect(await handedOver(toThread)).toEqual({ record: false, read: false });
  });

  test("it delivers a document to the shared Drive now: the next run starts without it", async () => {
    const toDrive = (id: string) =>
      updateRoutine(routineDeps(f), f.owner.id, f.org.id, id, { target: { type: "artifact" } });
    expect(await handedOver(toDrive)).toEqual({ record: false, read: false });
  });

  test("someone took the routine over: the next run starts without it", async () => {
    expect(await handedOver((id, admin) => takeOverRoutine(routineDeps(f), admin, f.org.id, id))).toEqual({
      record: false,
      read: false,
    });
  });

  test("someone took it over in a channel both read, or once the next run was fired: that run starts without it", async () => {
    const takeOver = (id: string, admin: string) => takeOverRoutine(routineDeps(f), admin, f.org.id, id);
    expect(await handedOver(async () => {}, { shared: true })).toEqual({ record: true, read: false });
    for (const options of [{ shared: true }, { afterFiring: true }]) {
      await f.close();
      expect(await handedOver(takeOver, options)).toEqual({ record: false, read: false });
    }
  });
});

describe("the messages a run starts with are the ones it may read", () => {
  const SAID = "the numbers for July";
  /** What the run is handed, with `change` made after it was fired and before it starts. */
  async function handed(
    target: (creatorId: string) => Promise<RoutineTarget>,
    change?: (routineId: string, creatorId: string) => Promise<unknown>,
  ) {
    f = await setup({ handOff: true });
    const bob = await addMember(f.db, f.org.id, "member", "bob");
    await f.db.update(schema.agents).set({ editorUserIds: [bob.id] });
    const to = await target(bob.id);
    await drainOutbox(f.db, f.handlers);
    const before = f.provider.calls.length;
    const routine = await channelRoutine(f, { target: to }, bob.id);
    await fire(f, routine.id, new Date());
    await change?.(routine.id, bob.id);
    await drainOutbox(f.db, f.handlers);
    const request = f.provider.calls[before]?.request;
    if (!request) throw new Error("the run never started");
    return `${systemText(request.system ?? "")}\n${JSON.stringify(request.messages)}`.includes(SAID);
  }
  const say = (userId: string, channelId: string) =>
    postPersonMessage({ db: f.db, pubsub: f.pubsub }, userId, f.org.id, channelId, { body: SAID });
  const theirDm = async (userId: string) => {
    await say(userId, (await openDm(f.db, userId, f.org.id, { agentId: f.agent.id })).id);
    return { type: "dm" } as const;
  };

  test("those of its creator's DM, when it reports there", async () => {
    expect(await handed(theirDm)).toBe(true);
  });

  test("those of a task's conversation, which nobody is a member of", async () => {
    const task = async (userId: string) => {
      const deps = { db: f.db, pubsub: f.pubsub };
      const issue = await createIssue(deps, { type: "agent", agentId: f.agent.id, channelId: f.general.id }, f.org.id, {
        title: "Refund",
        assignees: [{ type: "person", id: userId }],
      });
      const at = await openTaskConversation(f.db, { type: "person", userId }, f.org.id, issue.id);
      await postPersonMessage(deps, userId, f.org.id, at.channelId, { body: SAID, threadId: at.rootId });
      return { type: "conversation", channelId: at.channelId, threadId: at.rootId } as const;
    };
    expect(await handed(task)).toBe(true);
  });

  test("not once someone else took the routine over", async () => {
    expect(await handed(theirDm, (id) => takeOverRoutine(routineDeps(f), f.owner.id, f.org.id, id))).toBe(false);
  });

  test("not of a private channel its creator left", async () => {
    let room = "";
    const channel = async (bobId: string) => {
      room = (await createChannel(f.db, f.owner.id, f.org.id, { name: "vendas", visibility: "private" })).id;
      await addChannelMember(f.db, f.owner.id, f.org.id, room, { agentId: f.agent.id });
      await addChannelMember(f.db, f.owner.id, f.org.id, room, { userId: bobId });
      await say(f.owner.id, room);
      return { type: "channel", channelId: room } as const;
    };
    expect(await handed(channel)).toBe(true);
    await f.close();
    const leaves = (_: string, bobId: string) =>
      removeChannelMember(f.db, f.owner.id, f.org.id, room, { userId: bobId });
    expect(await handed(channel, leaves)).toBe(false);
  });

  test("not of the DM, when it writes a document for the shared Drive", async () => {
    const drive = async (userId: string) => {
      await theirDm(userId);
      return { type: "artifact" } as const;
    };
    expect(await handed(drive)).toBe(false);
  });
});

const readFile = (id: string) => ({ name: "read_artifact", input: { artifact_id: id } as Record<string, unknown> });
const readPage = (slug: string) => ({ name: "read_wiki_page", input: { page: slug } as Record<string, unknown> });

/** The owner's private board with one widget: `share` opens it to the workspace, `close` makes it private again. */
async function widgetOnBoard(deps: DashboardDeps) {
  const board = await createDashboard(deps, f.owner.id, f.org.id, {
    title: "Time",
    audience: "private",
    editPolicy: "owner",
  });
  const seenBy = (audience: "private" | "workspace") => () =>
    shareDashboard(deps, f.owner.id, f.org.id, board.id, { audience, roleIds: [], editPolicy: "viewers" });
  const widget = await insertWidget(deps, {
    orgId: f.org.id,
    dashboardId: board.id,
    agentId: f.agent.id,
    title: "Resumo",
    prompt: "Resuma.",
    format: "text",
    schedule: "manual",
    spec: { kind: "text", items: ["vazio"] },
    createdByUserId: f.owner.id,
  });
  const routineId = await syncWidgetRoutine(deps, f.org.id, widget.id, { ensure: true });
  if (!routineId) throw new Error("the widget has no routine");
  return { widget, routineId, share: seenBy("workspace"), close: seenBy("private") };
}

/** What a board everyone sees (`own`: only its creator) shows once a widget's refresh was asked to read what `make` leaves. */
async function shownOnBoard(make: () => Promise<string>, own = false, readWith = readFile) {
  const deps = {} as DashboardDeps;
  let ref = "";
  f = await setup({
    artifactTools: true,
    wikiTools: true,
    toolSources: [createDashboardToolSource(deps)],
    reply: (req) => {
      const seen = JSON.stringify(req.messages);
      if (!(req.tools ?? []).some((t) => t.name === "update_widget") || seen.includes("Updated:"))
        return { chunks: ["ok"] };
      if (!seen.includes('"type":"tool_result"')) return { chunks: [], toolUses: [readWith(ref)] };
      const items = [seen.includes(PRIVATE) ? PRIVATE : "not found"];
      return {
        chunks: [],
        toolUses: [{ name: "update_widget", input: { data: { kind: "text", items }, summary: "s" } }],
      };
    },
  });
  Object.assign(deps, { db: f.db, pubsub: f.pubsub, context: f.context });
  const bob = await addMember(f.db, f.org.id, "member", "bob");
  ref = await make();
  const { widget, share } = await widgetOnBoard(deps);
  if (!own) await share();
  const asks = own ? f.owner.id : bob.id;
  await askWidgetChange(deps, asks, f.org.id, widget.id, "Atualize.");
  await drainOutbox(f.db, f.handlers);
  return JSON.stringify((await getWidget(deps, asks, f.org.id, widget.id)).spec);
}

describe("a widget's refresh: whoever sees the board reads what it shows", () => {
  const onlyFor = (id: string, to: Pick<FileAccessInput, "users" | "agents" | "agentRows">) =>
    setFileAccess(f.artifactDeps, f.owner.id, f.org.id, id, { place: "edit", workspace: "none", roles: [], ...to });

  test("it doesn't read a private file that names its agent", async () => {
    const shown = await shownOnBoard(async () => {
      const { file } = await dmFile(f.owner.id);
      await onlyFor(file.id, { users: [], agents: "none", agentRows: [{ id: f.agent.id, level: "view" }] });
      return file.id;
    });
    expect(shown).toContain("not found");
    expect(shown).not.toContain(PRIVATE);
  });

  test("nor a Drive file its agent made that is kept to one person; one the workspace sees, it does", async () => {
    const made = (restrict: boolean) => async () => {
      const agent = { type: "agent", agentId: f.agent.id, channelId: f.general.id } as const;
      const file = await createArtifact(f.artifactDeps, agent, f.org.id, {
        title: PRIVATE,
        content: { kind: "document", markdown: `# ${PRIVATE}` },
      });
      await moveToSharedDrive(f.artifactDeps, agent, f.org.id, file.id);
      if (restrict)
        await onlyFor(file.id, { users: [{ id: f.owner.id, level: "edit" }], agents: "none", agentRows: [] });
      return file.id;
    };
    expect(await shownOnBoard(made(true))).toContain("not found");
    await f.close();
    expect(await shownOnBoard(made(false))).toContain(PRIVATE);
    await f.close();
    // On a board only its creator sees, nobody else reads it.
    expect(await shownOnBoard(made(true), true)).toContain(PRIVATE);
  });

  const page = (limited: boolean) => async () =>
    (
      await createWikiPage({ db: f.db }, { type: "person", userId: f.owner.id }, f.org.id, {
        title: "Pay",
        body: PRIVATE,
        ...(limited ? { audience: { mode: "people", userIds: [f.owner.id] } } : {}),
      })
    ).slug;

  test("nor a wiki page limited to some people", async () => {
    const shown = await shownOnBoard(page(true), false, readPage);
    expect(shown).toContain("not found");
    expect(shown).not.toContain(PRIVATE);
  });

  test("a wiki page the workspace reads, it does; a limited one too where only its creator sees the board", async () => {
    expect(await shownOnBoard(page(false), false, readPage)).toContain(PRIVATE);
    await f.close();
    expect(await shownOnBoard(page(true), true, readPage)).toContain(PRIVATE);
  });
});

describe("a widget's refresh starts from the ones made for whoever sees its board now", () => {
  type Board = Awaited<ReturnType<typeof widgetOnBoard>>;

  const SOUGHT = "ledger of overtime";
  /**
   * Whether the refresh after `change` is told what the first one read, and finds what it searched for, on a board
   * private or `shared` from the start.
   */
  async function toldNext(change: (board: Board) => Promise<unknown>, shared = false) {
    const deps = {} as DashboardDeps;
    let fileId = "";
    let again = false;
    f = await setup({
      artifactTools: true,
      contextTools: true,
      toolSources: [createDashboardToolSource(deps)],
      reply: (req) => {
        const seen = JSON.stringify(req.messages);
        if (!(req.tools ?? []).some((t) => t.name === "update_widget") || seen.includes("Updated:"))
          return { chunks: ["ok"] };
        if (!seen.includes('"type":"tool_result"')) {
          const search = { name: "list_artifacts", input: { query: SOUGHT } };
          const recall = { name: "search_context", input: { query: "ledger overtime" } };
          return { chunks: [], toolUses: again ? [recall] : [readFile(fileId), search] };
        }
        const data = { kind: "text", items: ["ok"] };
        return { chunks: [], toolUses: [{ name: "update_widget", input: { data, summary: "s" } }] };
      },
    });
    Object.assign(deps, { db: f.db, pubsub: f.pubsub, context: f.context });
    const agent = { type: "agent", agentId: f.agent.id, channelId: f.general.id } as const;
    const content = { kind: "document", markdown: `# ${PRIVATE}` } as const;
    const file = await createArtifact(f.artifactDeps, agent, f.org.id, { title: PRIVATE, content });
    await moveToSharedDrive(f.artifactDeps, agent, f.org.id, file.id);
    fileId = file.id;
    const board = await widgetOnBoard(deps);
    if (shared) await board.share();
    await fire(f, board.routineId, new Date());
    await drainOutbox(f.db, f.handlers);
    await change(board);
    await drainOutbox(f.db, f.handlers);
    again = true;
    const before = f.provider.calls.length;
    await fire(f, board.routineId, new Date(Date.now() + 60_000));
    await drainOutbox(f.db, f.handlers);
    const request = f.provider.calls[before]?.request;
    if (!request) throw new Error("the second refresh never started");
    const told = `${systemText(request.system ?? "")}\n${JSON.stringify(request.messages)}`.includes(PRIVATE);
    const found = f.provider.calls
      .slice(before)
      .some((c) => /your earlier step.*ledger/.test(JSON.stringify(c.request.messages)));
    return { told, found };
  }

  test("what one did while only its creator saw the board stays out once others see it", async () => {
    expect(await toldNext((board) => board.share())).toEqual({ told: false, found: false });
  });

  test("with the same people seeing it, the next one finds what the last did by searching", async () => {
    expect(await toldNext(async () => {})).toEqual({ told: false, found: true });
    await f.close();
    expect(await toldNext(async () => {}, true)).toEqual({ told: false, found: true });
  });

  /** A file saved by a refresh fired now. */
  const saves = async (routineId: string) =>
    createArtifact(f.artifactDeps, await firing(routineId), f.org.id, {
      title: PRIVATE,
      content: { kind: "document", markdown: `# ${PRIVATE}` },
    });
  async function boardAndDeps() {
    f = await setup({ artifactTools: true });
    return widgetOnBoard({ db: f.db, pubsub: f.pubsub, context: f.context });
  }
  const next = async (routineId: string) => {
    await f.db.update(schema.routineRuns).set({ status: "silent", finishedAt: new Date() });
    return firing(routineId);
  };

  test("a file one saved while only its creator saw the board stays out once others see it", async () => {
    const board = await boardAndDeps();
    const file = await saves(board.routineId);
    const own = await next(board.routineId);
    expect(await listed(own)).toContain(file.id);
    expect((await getArtifact(f.artifactDeps, own, f.org.id, file.id)).id).toBe(file.id);
    await board.share();
    const run = await next(board.routineId);
    expect(await listed(run)).not.toContain(file.id);
    await refused(run, file.id);
  });

  test("a file one saved for a board others see is there for the next one", async () => {
    const board = await boardAndDeps();
    await board.share();
    const file = await saves(board.routineId);
    const run = await next(board.routineId);
    expect(await listed(run)).toContain(file.id);
    expect((await getArtifact(f.artifactDeps, run, f.org.id, file.id)).id).toBe(file.id);
  });

  test("one fired for a board others see keeps to what they may read, if the board turns private meanwhile", async () => {
    const board = await boardAndDeps();
    const file = await saves(board.routineId);
    await board.share();
    const run = await next(board.routineId);
    await board.close();
    expect(await listed(run)).not.toContain(file.id);
    await refused(run, file.id);
  });
});
