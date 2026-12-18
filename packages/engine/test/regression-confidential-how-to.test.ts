import { afterEach, expect, test } from "bun:test";
import { createContextToolSource, type ToolContext } from "../src";
import { type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
});

// Guards bc076ecf3c: save_how_to asked the model to write down "the names of the secrets it uses", so a how-to kept
// the names a workspace's credentials go by. Its rule now matches the learning job's: a how-to says which key it
// needs from a person (request_secret) and never holds a secret's value. Where a key file sits on the agent's own
// computer is kept on purpose since a later fix (how to reach a system is not a secret).
test("save_how_to asks for the key through request_secret and never for a secret's name or value", async () => {
  f = await setup();
  const ctx: ToolContext = {
    db: f.db,
    orgId: f.org.id,
    agentId: f.agent.id,
    runId: "",
    channelId: f.general.id,
    threadRootId: "",
    triggerMessageId: "",
  };
  const tools = await createContextToolSource(f.context).tools(ctx);
  const description = tools.find((t) => t.name === "save_how_to")?.description ?? "";
  expect(description).toContain("which key it needs from a person through request_secret");
  expect(description).toContain("never a secret's value");
  expect(description).not.toMatch(/names? of the secrets?/i);
});
