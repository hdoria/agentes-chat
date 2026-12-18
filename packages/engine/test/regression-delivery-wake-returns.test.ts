import { afterEach, describe, expect, test } from "bun:test";
import { and, eq, schema } from "@agenteschat/db";
import {
  drainOutbox,
  FOLLOW_UP_JOB,
  FOLLOW_UP_TOOL,
  invokeToolForRun,
  pendingReturns,
  postPersonMessage,
  runReturns,
} from "../src";
import { type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

describe("a run's returns still to come", () => {
  // Guards 6ae5087262: a run's own returns were read from everything its agent wrote, not from the wakes still
  // queued, so a line whose wake would never come counted as a return to come for the run while the returns list
  // already left it out.
  test("are the lines whose wake is still queued, as in the returns list", async () => {
    f = await setup({ followUps: true });
    await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, {
      body: "@dev acompanha o deploy",
    });
    await drainOutbox(f.db, f.handlers);
    const [run] = await f.db.select().from(schema.agentRuns);
    if (!run) throw new Error("no run");
    const out = await invokeToolForRun(
      { db: f.db, pubsub: f.pubsub, tools: f.tools },
      { orgId: f.org.id, agentId: f.agent.id, runId: run.id, machineId: "" },
      { id: "fu-1", name: FOLLOW_UP_TOOL, input: { minutes: 30, note: "Check the deploy.", about: "ver o deploy" } },
    );
    const line = out.result.content.match(/Follow-up (\S+) set/)?.[1] ?? "";
    expect((await runReturns(f.db, run)).map((r) => r.id)).toEqual([line]);
    expect((await pendingReturns(f.db, f.owner.id, f.org.id)).map((r) => r.messageId)).toEqual([line]);

    // Its wake is no longer queued (it failed for good): nothing will bring the agent back for it.
    await f.db
      .update(schema.outbox)
      .set({ status: "failed" })
      .where(and(eq(schema.outbox.orgId, f.org.id), eq(schema.outbox.kind, FOLLOW_UP_JOB)));
    expect(await pendingReturns(f.db, f.owner.id, f.org.id)).toEqual([]);
    expect(await runReturns(f.db, run)).toEqual([]);
  });
});
