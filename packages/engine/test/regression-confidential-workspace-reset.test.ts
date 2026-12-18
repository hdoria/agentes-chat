import { afterEach, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import { drainOutbox, requestReset } from "../src";
import { type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(() => f?.close());

const reset = async () => {
  expect((await requestReset(f.db, f.owner.id, f.org.id)).started).toBe(true);
  await drainOutbox(f.db, f.handlers);
};

// Guards c3d3036cf7: a reset starts a workspace over, but what its Telegram bot heard (people's chats and messages,
// kept only here) stayed behind. The connection itself is the workspace's and stays; what it heard goes.
test("a workspace reset erases what its Telegram bot heard and keeps the bot's connection", async () => {
  f = await setup();
  const [bot] = await f.db
    .insert(schema.connectorConnections)
    .values({
      orgId: f.org.id,
      connector: "telegram",
      toolPrefix: "telegram",
      label: "Support bot",
      serverUrl: "https://telegram.example.com/mcp",
      authType: "none",
    })
    .returning();
  if (!bot) throw new Error("no connection");
  await f.db.insert(schema.telegramUpdates).values({
    orgId: f.org.id,
    connectionId: bot.id,
    updateId: 1,
    chatId: "100",
    chatType: "private",
    senderName: "Ana Example",
    text: "my order number is 4815",
    kind: "message",
  });

  await reset();

  expect(await f.db.select().from(schema.telegramUpdates).where(eq(schema.telegramUpdates.orgId, f.org.id))).toEqual(
    [],
  );
  const kept = await f.db
    .select({ id: schema.connectorConnections.id })
    .from(schema.connectorConnections)
    .where(eq(schema.connectorConnections.orgId, f.org.id));
  expect(kept.map((c) => c.id)).toContain(bot.id);
});

// Guards 0da6090de7: the reset keeps the workspace's people, so it keeps the apps they have open too. Erasing their
// open connections would show them offline and let pushes through while they look at the app.
test("a workspace reset keeps the app connections its people have open", async () => {
  f = await setup();
  await f.db.insert(schema.presenceConnections).values({
    connectionId: "conn-owner-web",
    orgId: f.org.id,
    userId: f.owner.id,
    processId: crypto.randomUUID(),
  });

  await reset();

  const open = await f.db
    .select({ connectionId: schema.presenceConnections.connectionId, userId: schema.presenceConnections.userId })
    .from(schema.presenceConnections)
    .where(eq(schema.presenceConnections.orgId, f.org.id));
  expect(open).toEqual([{ connectionId: "conn-owner-web", userId: f.owner.id }]);
});
