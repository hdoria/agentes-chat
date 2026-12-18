import { afterEach, expect, test } from "bun:test";
import { agentSearchChannels, createArtifact, getArtifact, listArtifacts, NotFoundError, openDm } from "../src";
import { type Fixture, setup } from "./fixtures";
import { briefs, channelRoutine, fire } from "./routine-fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
});

// Guards 379bcec793: the conversation a routine reports to joined the channels its run reads, and the Drive's reach
// used the same list, so a DM routine's run listed and opened its creator's own files in that DM. A routine reads
// where it reports, but never holds its creator's files (ADR 0053 §2).
test("a DM routine's run reads its creator's DM, but neither lists nor opens the creator's files there", async () => {
  f = await setup();
  const dm = await openDm(f.db, f.owner.id, f.org.id, { agentId: f.agent.id });
  const file = await createArtifact(f.artifactDeps, { type: "person", userId: f.owner.id }, f.org.id, {
    title: "Payroll notes",
    channelId: dm.id,
    content: { kind: "document", markdown: "# Payroll notes" },
  });
  const routine = await channelRoutine(f, { target: { type: "dm" } });
  const fired = await fire(f, routine.id, new Date());
  const room = (await briefs(f))[0]?.channelId ?? "";
  const actor = { type: "agent" as const, agentId: f.agent.id, channelId: room, runId: fired.agentRunId };

  // The conversation it reports to is still read.
  expect(await agentSearchChannels(f.db, f.org.id, f.agent.id, room)).toContain(dm.id);
  // Its creator's file there is not the routine's.
  expect((await listArtifacts(f.db, actor, f.org.id)).map((a) => a.id)).not.toContain(file.id);
  await expect(getArtifact(f.artifactDeps, actor, f.org.id, file.id)).rejects.toBeInstanceOf(NotFoundError);
});
