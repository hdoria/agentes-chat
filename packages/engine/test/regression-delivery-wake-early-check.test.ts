import { afterEach, describe, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import {
  addChannelMember,
  createAgent,
  createJobHandlers,
  EARLY_CHECK_JOB,
  type OutboxJob,
  postPersonMessage,
  type RouterStrategy,
  updateChannel,
} from "../src";
import { type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const post = (body: string) =>
  postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, { body });
const agent = async (name: string, handle: string) => {
  const made = await createAgent(f.db, f.owner.id, f.org.id, { name, handle }, { model: "claude-sonnet-5-5" });
  await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { agentId: made.id });
  return made;
};

describe("a waiting run's early check, after a message the router gives to several agents", () => {
  // Guards 8026fdded5: the early check was scheduled at the top of `message.posted`, before the routing. In a channel
  // that answers in threads a message that calls several agents joins no run, but before the routing it had started
  // none yet, so it was read as joining the person's run waiting under an earlier message and checked that run early.
  test("is scheduled once the message is routed: a message the router sends to several agents checks no other run", async () => {
    f = await setup();
    const theo = await agent("Theo", "theo");
    const ops = await agent("Ops", "ops");
    await updateChannel(f.db, f.owner.id, f.org.id, f.general.id, { replyInThreads: true });
    // Ops waits, answering under an earlier message of the same person (asked long enough ago to be no follow-up).
    await post("@ops confere o deploy de ontem");
    const [waiting] = await f.db.select().from(schema.agentRuns).where(eq(schema.agentRuns.agentId, ops.id));
    if (!waiting) throw new Error("no run");
    expect(waiting.replyInThread).toBe(true);
    await f.db
      .update(schema.agentRuns)
      .set({ status: "waiting_input", createdAt: new Date(Date.now() - 60 * 60_000) })
      .where(eq(schema.agentRuns.id, waiting.id));

    const scores: Record<string, number> = { [f.agent.id]: 0.95, [theo.id]: 0.95 };
    const strategy: RouterStrategy = {
      name: "fake",
      async decide(input) {
        return {
          agents: input.candidates.map((c) => ({ agentId: c.agentId, score: scores[c.agentId] ?? 0 })),
          needsAgent: 0.95,
          forEveryone: 0.95,
        };
      },
    };
    const handlers = createJobHandlers({
      ...f.jobDeps,
      router: { enabled: true, model: "claude-haiku-5-5", strategy },
    });
    const asked = await post("gente, quem de vocês revisa o PR 12?");
    await handlers["message.posted"]?.({ orgId: f.org.id, payload: { messageId: asked.id } } as unknown as OutboxJob, {
      finalAttempt: false,
    });

    const started = await f.db.select().from(schema.agentRuns).where(eq(schema.agentRuns.triggerMessageId, asked.id));
    expect(started.map((r) => r.agentId).sort()).toEqual([f.agent.id, theo.id].sort());
    const checks = await f.db.select().from(schema.outbox).where(eq(schema.outbox.kind, EARLY_CHECK_JOB));
    expect(checks.map((c) => c.payload.runId)).not.toContain(waiting.id);
  });
});
