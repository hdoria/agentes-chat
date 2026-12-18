import { afterEach, expect, test } from "bun:test";
import { eq, schema, sql } from "@agenteschat/db";
import { drainOutbox, postPersonMessage, usageQueue } from "../src";
import { type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

/** The agent's run for `body`, moved to wait on its budget: a row of its usage queue. */
async function waitingOnBudget(body: string) {
  const asked = await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, { body });
  await drainOutbox(f.db, f.handlers);
  const [run] = await f.db.select().from(schema.agentRuns);
  if (!run) throw new Error("no run");
  await f.db
    .update(schema.agentRuns)
    .set({
      status: "waiting_input",
      transcript: { waitingForBrain: { code: "budget", machineId: "", kind: "model" } } as never,
    })
    .where(eq(schema.agentRuns.id, run.id));
  return asked;
}

// Guards 81a9607f75: the queue's "written since" read "after the ask" by the ask's own time, which a JS Date cuts to
// milliseconds while Postgres keeps microseconds; the ask itself then counted, and its author showed as someone who
// wrote after it. Only what others wrote after the ask counts.
test("the usage queue never counts the ask itself as written after it", async () => {
  f = await setup({ reply: () => ({ chunks: ["pela API"] }) });
  const asked = await waitingOnBudget("@dev faz o relatório");
  // Stored with a part of a millisecond, as Postgres keeps it: its time read back is cut below it.
  await f.db.execute(
    sql`update ${schema.messages} set created_at = created_at + interval '400 microseconds' where id = ${asked.id}::uuid`,
  );

  const q = await usageQueue(f.db, f.owner.id, f.org.id, f.agent.id);
  expect(q.rows).toHaveLength(1);
  expect(q.rows[0]).toMatchObject({ messageId: asked.id, after: { count: 0, names: [] } });
});
