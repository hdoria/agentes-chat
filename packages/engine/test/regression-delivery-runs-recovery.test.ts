import { afterEach, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import {
  drainLocalRuns,
  drainOutbox,
  listMessages,
  postPersonMessage,
  recoverStaleRuns,
  type ToolSource,
} from "../src";
import { type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

/** A tool that starts the server's shutdown while it runs, then ends ok: the run is handed back between steps. */
const shutdownMidTool: ToolSource = {
  name: "deploy-sim",
  tools: async () => [
    {
      name: "long_task",
      description: "A long task",
      scope: "",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      async execute() {
        void drainLocalRuns(0, { graceMs: 0 });
        return { content: "task ok" };
      },
    },
  ],
};

// Guards c2cea70751: a run whose server went away for a long outage (hours, not minutes) is taken up again as it was
// when the server is back, instead of failing with the "interrupted" notice and leaving the person without an answer.
test("a run left by a server that was down for two hours resumes and answers, instead of failing", async () => {
  f = await setup({
    toolSources: [shutdownMidTool],
    reply: (_req, call) =>
      call === 1
        ? { chunks: ["Trabalhando nisso."], toolUses: [{ name: "long_task", input: {} }] }
        : { chunks: ["Pronto."] },
  });
  await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, {
    body: "@dev faz a tarefa longa",
  });
  await drainOutbox(f.db, f.handlers, { maxBatches: 1 });
  const [run] = await f.db.select().from(schema.agentRuns);
  if (!run) throw new Error("no run");
  // The old process held the run's job when it died, two hours ago: no beat since.
  const [job] = (await f.db.select().from(schema.outbox)).filter(
    (j) => j.kind === "agent_run.execute" && (j.payload as { runId?: string }).runId === run.id,
  );
  await f.db
    .update(schema.outbox)
    .set({ status: "processing", lockedUntil: new Date(Date.now() + 600_000), lockedBy: "dead-worker" })
    .where(eq(schema.outbox.id, job?.id ?? ""));
  await f.db
    .update(schema.agentRuns)
    .set({ heartbeatAt: new Date(Date.now() - 2 * 60 * 60_000) })
    .where(eq(schema.agentRuns.id, run.id));

  expect(await recoverStaleRuns({ db: f.db, pubsub: f.pubsub })).toEqual({
    resumed: [run.id],
    failed: [],
    requeued: [],
  });
  await drainOutbox(f.db, f.handlers);
  const [after] = await f.db.select().from(schema.agentRuns).where(eq(schema.agentRuns.id, run.id));
  expect(after?.status).toBe("done");
  expect((await listMessages(f.db, f.owner.id, f.org.id, f.general.id)).at(-1)?.body).toBe("Pronto.");
});
