import { afterEach, expect, test } from "bun:test";
import { MACHINE_PROTOCOL_VERSION } from "@agenteschat/adapters";
import { asc, eq, schema } from "@agenteschat/db";
import type { ModelRequest } from "@agenteschat/providers";
import {
  type Brain,
  type BrainEvent,
  type BrainTurn,
  createAgent,
  createJobHandlers,
  drainOutbox,
  executeToolForRun,
  grantScopes,
  listMessages,
  type MachineStatus,
  postPersonMessage,
} from "../src";
import { type Fixture, setup } from "./fixtures";
import { pairMachine } from "./machine-fixtures";
import { ALL_GITHUB_SCOPES, fakeGithub } from "./tool-fixtures";

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const RUNNER = {
  hostname: "mac",
  os: "darwin" as const,
  arch: "arm64",
  version: "0.8.0",
  protocol: MACHINE_PROTOCOL_VERSION,
  workspace: "/Users/w/agentes",
};

const statusOf = (machineId: string): MachineStatus => ({
  id: machineId,
  orgId: "org",
  name: "MacBook",
  online: true,
  execAllowed: true,
  os: "darwin",
  protocol: 8,
  executors: { claude: { version: "2.1.300", loggedIn: true }, detectedAt: new Date().toISOString() },
});

const WHY = "The checks passed and the change was reviewed: this action finishes what was asked.";

/** @dev (the model loop) asks @infra on "deploy" and tells the person it asked. */
const devAsksInfra = (req: ModelRequest) => {
  const last = JSON.stringify(req.messages.at(-1)?.content);
  if (last.includes("tool_result")) return { chunks: ["Asked @infra to merge it; I'll tell you when it's done."] };
  if (last.includes("deploy"))
    return {
      chunks: [],
      toolUses: [{ name: "ask_agent", input: { agent: "@infra", question: "Can you merge PR 7 in acme/app?" } }],
    };
  return { chunks: ["ok"] };
};

// Guards d91b02ec69: a consulted agent's approval goes to the conversation of the person behind the question
// (ADR 0034), since nobody reads the agents' DM. An agent thinking on a computer (its call through the bridge) once
// left the card in that DM, where the person never saw it and the work waited for good.
test("a consulted agent on a computer posts its approval card where the person asked, not in the agents' DM", async () => {
  const gh = fakeGithub();
  f = await setup({ askAgent: true, toolSources: [gh.source], reply: devAsksInfra });
  const infra = await createAgent(
    f.db,
    f.owner.id,
    f.org.id,
    {
      name: "Infra",
      handle: "infra",
      role: "Infrastructure",
      instructions: "You run the servers.",
      credentialId: f.credential.id,
    },
    { model: "claude-sonnet-5-5" },
  );
  await grantScopes(f.db, f.org.id, infra.id, ALL_GITHUB_SCOPES);
  // @infra thinks with Claude Code on its computer, and asks for the merge through the bridge.
  const paired = await pairMachine({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, {
    name: "MacBook",
    ...RUNNER,
    exec: true,
  });
  await f.db
    .update(schema.agents)
    .set({ machineId: paired.machineId, brain: "claude_code" })
    .where(eq(schema.agents.id, infra.id));
  const brain: Brain = {
    kind: "claude_code",
    async *run(turn: BrainTurn): AsyncIterable<BrainEvent> {
      const id = { orgId: turn.orgId, agentId: turn.agentId, runId: turn.runId, machineId: paired.machineId };
      await executeToolForRun(f.jobDeps, id, {
        id: "call-1",
        name: "github_merge_pr",
        input: { repo: "acme/app", pr: 7, why: WHY },
      });
      yield { type: "done", text: "" };
    },
  };
  const handlers = createJobHandlers({
    ...f.jobDeps,
    brains: { claude_code: () => brain },
    machines: { status: async (id) => statusOf(id) },
  });

  await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, {
    body: "@dev deploy the fix",
  });
  await drainOutbox(f.db, handlers);

  const [consultation] = await f.db
    .select()
    .from(schema.agentConsultations)
    .orderBy(asc(schema.agentConsultations.createdAt));
  if (!consultation?.targetRunId) throw new Error("the consulted run didn't start");
  const [consulted] = await f.db
    .select()
    .from(schema.agentRuns)
    .where(eq(schema.agentRuns.id, consultation.targetRunId));
  expect(consulted).toMatchObject({ agentId: infra.id, channelId: consultation.channelId, status: "waiting_approval" });
  const [approval] = await f.db.select().from(schema.approvals);
  if (!approval?.messageId) throw new Error("no approval card");
  const [card] = await f.db.select().from(schema.messages).where(eq(schema.messages.id, approval.messageId));
  expect(card).toMatchObject({ channelId: f.general.id, authorAgentId: infra.id });
  expect(card?.channelId).not.toBe(consultation.channelId);
  // The person sees it where they asked.
  const seen = await listMessages(f.db, f.owner.id, f.org.id, f.general.id);
  expect(seen.some((m) => m.meta.approvalId === approval.id)).toBe(true);
});
