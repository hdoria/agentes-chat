import { afterEach, describe, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import {
  createFileArtifact,
  createJobHandlers,
  type OutboxJob,
  postPersonMessage,
  type RouterStrategy,
  updateChannel,
} from "../src";
import { type Fixture, setup } from "./fixtures";
import { personActor } from "./live-fixtures";

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const PAGE = new TextEncoder().encode("<!doctype html><main><h2>Planos</h2><p>Ouro: R$ 90</p></main>");

describe("a run the router starts on a message of one file, in a channel that replies in threads", () => {
  // Guards b4017b191a: starting a run read only some fields of its trigger, not its files, so a run the router (or a
  // routine) started on a message of one picture, video, PDF or page answered in a thread under it, when that file's
  // talk is its comments (ADR 0214, ADR 0199 addendum of 2026-12-14).
  test("answers in the channel, never in a thread under the file; words alone still answer under their message", async () => {
    f = await setup();
    await updateChannel(f.db, f.owner.id, f.org.id, f.general.id, { replyInThreads: true });
    const pickDev: RouterStrategy = {
      name: "fake",
      async decide(input) {
        return { agents: input.candidates.map((c) => ({ agentId: c.agentId, score: 0.95 })), needsAgent: 0.95 };
      },
    };
    const handlers = createJobHandlers({
      ...f.jobDeps,
      router: { enabled: true, model: "claude-haiku-5-5", strategy: pickDev },
    });
    const routed = (messageId: string) =>
      handlers["message.posted"]?.({ orgId: f.org.id, payload: { messageId } } as unknown as OutboxJob, {
        finalAttempt: false,
      });
    const page = await createFileArtifact(f.artifactDeps, personActor(f.owner.id), f.org.id, {
      title: "Planos",
      name: "planos.html",
      bytes: PAGE,
      channelId: f.general.id,
    });
    const shown = await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, {
      body: "Alguém revisa esta página de planos?",
      attachments: [page.id],
    });
    await routed(shown.id);
    // That run ended, so the next message starts a run of its own instead of joining it.
    await f.db
      .update(schema.agentRuns)
      .set({ status: "done", finishedAt: new Date() })
      .where(eq(schema.agentRuns.triggerMessageId, shown.id));
    const words = await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, {
      body: "Alguém revisa o texto dos planos?",
    });
    await routed(words.id);

    const runOf = async (id: string) =>
      (await f.db.select().from(schema.agentRuns).where(eq(schema.agentRuns.triggerMessageId, id)))[0];
    expect((await runOf(shown.id))?.replyInThread).toBe(false);
    expect((await runOf(words.id))?.replyInThread).toBe(true);
  });
});
