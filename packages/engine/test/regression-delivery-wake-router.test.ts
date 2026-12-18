import { afterEach, describe, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import { createJobHandlers, type OutboxJob, postPersonMessage, type RouterStrategy } from "../src";
import { type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const post = (body: string, threadId?: string) =>
  postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, { body, threadId });

describe("a message delivered to a task in progress", () => {
  // Guards 82d935a3b4: a thread reply with no mention went into the agent's run at work (steering), and then the
  // router also routed it, so the agent answered the same message twice, in a second run.
  test("is never routed again: the router is not asked and no second run starts", async () => {
    f = await setup();
    const asked: string[] = [];
    const pickAll: RouterStrategy = {
      name: "fake",
      async decide(input) {
        asked.push(input.message.body);
        return { agents: input.candidates.map((c) => ({ agentId: c.agentId, score: 0.95 })), needsAgent: 0.95 };
      },
    };
    const handlers = createJobHandlers({
      ...f.jobDeps,
      router: { enabled: true, model: "claude-haiku-5-5", strategy: pickAll },
    });
    const ask = await post("@dev prepara o relatório");
    const [run] = await f.db.select().from(schema.agentRuns);
    if (!run) throw new Error("no run");
    const reply = await post("inclui setembro", ask.id);
    const [stored] = await f.db.select().from(schema.messages).where(eq(schema.messages.id, reply.id));
    expect(stored?.meta).toMatchObject({ steeredRunIds: [run.id] });
    // The run read it and finished before the message's routing job came.
    await f.db
      .update(schema.agentRuns)
      .set({ status: "done", finishedAt: new Date(), pendingMessageIds: [] })
      .where(eq(schema.agentRuns.id, run.id));

    await handlers["message.posted"]?.({ orgId: f.org.id, payload: { messageId: reply.id } } as unknown as OutboxJob, {
      finalAttempt: false,
    });
    expect((await f.db.select().from(schema.agentRuns)).map((r) => r.id)).toEqual([run.id]);
    expect(asked).toEqual([]);
  });
});
