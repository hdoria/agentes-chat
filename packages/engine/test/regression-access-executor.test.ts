import { afterEach, expect, test } from "bun:test";
import { MACHINE_PROTOCOL_VERSION } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import {
  type Brain,
  type BrainEvent,
  type BrainTurn,
  clearPlanLimits,
  createJobHandlers,
  drainOutbox,
  type MachineStatus,
  postPersonMessage,
} from "../src";
import { codeSession } from "./code-session-helpers";
import { type Fixture, setup } from "./fixtures";
import { pairMachine } from "./machine-fixtures";

let f: Fixture;
afterEach(() => {
  clearPlanLimits();
  return f?.close();
});

const RUNNER = { os: "darwin" as const, arch: "arm64", version: "0.8.0", protocol: MACHINE_PROTOCOL_VERSION };

const statusOf = (id: string): MachineStatus => ({
  id,
  orgId: "org",
  name: "Mac",
  online: true,
  execAllowed: true,
  os: "darwin",
  protocol: MACHINE_PROTOCOL_VERSION,
  executors: { claude: { version: "2.1.300", loggedIn: true }, detectedAt: new Date().toISOString() },
});

async function pair(name: string) {
  const { machineId } = await pairMachine({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, {
    name,
    hostname: name,
    ...RUNNER,
    exec: true,
  });
  await f.db
    .update(schema.machines)
    .set({ online: true, lastSeenAt: new Date() })
    .where(eq(schema.machines.id, machineId));
  return machineId;
}

/** The agent thinks with Claude Code on `home`, where another person's turn already waits for room. */
async function fullHome() {
  const home = await pair("home");
  await f.db
    .update(schema.agents)
    .set({ machineId: home, brain: "claude_code" })
    .where(eq(schema.agents.id, f.agent.id));
  // No key the API could answer with: nothing stands in.
  await f.db.update(schema.providerCredentials).set({ revokedAt: new Date() });
  const id = Bun.randomUUIDv7();
  await f.db.insert(schema.agentRuns).values({
    orgId: f.org.id,
    agentId: f.agent.id,
    channelId: f.general.id,
    threadRootId: id,
    triggerMessageId: id,
    trigger: "mention",
    hop: 1,
    status: "waiting_input",
    waitingMachineId: home,
    transcript: {
      waitingForBrain: { kind: "claude_code", machineId: home, code: "busy", waitId: Bun.randomUUIDv7() },
      roomPeople: true,
      roomWaitSince: Date.now() - 60_000,
    },
  });
  return home;
}

function handlersSeeing() {
  const seen: BrainTurn[] = [];
  const brain: Brain = {
    kind: "claude_code",
    async *run(turn) {
      seen.push(turn);
      yield { type: "usage", input: 10, output: 2, source: "plan" } as BrainEvent;
      yield { type: "done", text: "Pronto." } as BrainEvent;
    },
  };
  const handlers = createJobHandlers({
    ...f.jobDeps,
    brains: { claude_code: () => brain },
    machines: { status: async (id) => statusOf(id) },
  });
  return { handlers, seen };
}

// Guards 91324b625a. A code session's worktree lives on the session's computer (ADR 0214, 0215): a turn that thought
// on another computer would run its CLI where the branch and the uncommitted work are not, or worse in someone
// else's checkout. A person's reply in the session, behind a full home computer, used to spill over to the owner's
// laptop like any fresh turn (spill.test.ts holds that the same full computer spills a reply outside a session).
test("a code session's run never spills over to another computer, even when its own is full", async () => {
  f = await setup();
  const home = await fullHome();
  const laptop = await pair("laptop");

  const row = await codeSession(f, { machineId: home });
  const { handlers, seen } = handlersSeeing();
  const asked = await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, row.channelId, {
    body: "@dev fix the coupon line",
    threadId: row.rootMessageId,
  });
  await drainOutbox(f.db, handlers);
  const [run] = await f.db.select().from(schema.agentRuns).where(eq(schema.agentRuns.triggerMessageId, asked.id));
  // Behind the turn already waiting there, it waits its turn at home: no turn on the laptop, no spill recorded.
  expect(seen.map((t) => t.session?.machineId)).not.toContain(laptop);
  expect(run?.transcript).not.toHaveProperty("spill");
  expect(run).toMatchObject({ status: "waiting_input", waitingMachineId: home });
});
