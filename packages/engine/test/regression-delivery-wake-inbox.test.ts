import { afterEach, describe, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import { createAgentRuns, insertMessage, postPersonMessage, queueOnRun, releaseInbox } from "../src";
import { type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const runById = async (id: string) =>
  (await f.db.select().from(schema.agentRuns).where(eq(schema.agentRuns.id, id)))[0];
const say = (threadId: string, body: string) =>
  insertMessage(f.db, {
    orgId: f.org.id,
    channelId: f.general.id,
    threadId,
    author: { type: "person", userId: f.owner.id },
    body,
  });

describe("an ended run's unread messages that join a run already at work", () => {
  // Guards 0242ad9abe: a hand-on that joins a run at work queued only its trigger there, so the other unread
  // messages left the dead run and reached no run at all: the agent never read them.
  test("every unread message reaches the run it joins, not only the last one", async () => {
    f = await setup();
    const ask = await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, {
      body: "@dev prepara o relatório",
    });
    const [ended] = await f.db.select().from(schema.agentRuns);
    if (!ended) throw new Error("no run");
    const first = await say(ask.id, "inclui setembro");
    const second = await say(ask.id, "e outubro também");
    await queueOnRun(f.db, ended.id, first.id);
    await queueOnRun(f.db, ended.id, second.id);
    await f.db
      .update(schema.agentRuns)
      .set({ status: "done", finishedAt: new Date() })
      .where(eq(schema.agentRuns.id, ended.id));
    // Meanwhile another message started the agent's next run in the same conversation.
    const next = await say(ask.id, "@dev e o gráfico?");
    const [working] = await f.db.transaction((tx) => createAgentRuns(tx, next, [f.agent.id], "mention"));
    if (!working) throw new Error("no run");

    const handed = await releaseInbox(f.db, f.pubsub, ended, { reason: "done" });
    expect(handed?.runId).toBe(working.id);
    expect([...((await runById(working.id))?.pendingMessageIds ?? [])].sort()).toEqual([first.id, second.id].sort());
    expect((await runById(ended.id))?.pendingMessageIds).toEqual([]);
  });
});
