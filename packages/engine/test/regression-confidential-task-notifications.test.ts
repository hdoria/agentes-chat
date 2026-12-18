import { afterEach, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import {
  CONFIDENTIAL_STUB,
  createIssue,
  drainOutbox,
  markThreadConfidential,
  openTaskConversation,
  postPersonMessage,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
});

const person = (userId: string) => ({ type: "person" as const, userId });

// Guards 81d59fc1ff: a task conversation's reply was told to the task's followers with its
// body as the snippet, and a sealed message's body is the stub, so the inbox quoted it. A confidential thread's
// message is told like any other reply there, with no text at all (ADR 0190).
test("a sealed reply in a task's conversation reaches the task's followers with no text", async () => {
  f = await setup();
  const deps = { db: f.db, pubsub: f.pubsub };
  const bia = await addMember(f.db, f.org.id, "member", "Bia");
  const issue = await createIssue(deps, person(bia.id), f.org.id, { title: "Refund the order" });
  const at = await openTaskConversation(f.db, person(f.owner.id), f.org.id, issue.id);
  await f.db.transaction((tx) =>
    markThreadConfidential(tx, { orgId: f.org.id, channelId: at.channelId, rootId: at.rootId }),
  );
  const reply = await postPersonMessage(deps, f.owner.id, f.org.id, at.channelId, {
    body: "The customer's card ends in 4242",
    threadId: at.rootId,
  });
  const [stored] = await f.db.select().from(schema.messages).where(eq(schema.messages.id, reply.id));
  expect([stored?.body, stored?.meta.confidential]).toEqual([CONFIDENTIAL_STUB, true]);

  await drainOutbox(f.db, f.handlers);
  const told = await f.db.select().from(schema.notifications).where(eq(schema.notifications.userId, bia.id));
  expect(told.map((n) => n.kind)).toEqual(["issue_comment"]);
  expect(told[0]?.source).toMatchObject({ issueId: issue.id, messageId: reply.id });
  expect(told[0]?.latest.text ?? "").toBe("");
  expect(JSON.stringify(told)).not.toContain(CONFIDENTIAL_STUB);
  expect(JSON.stringify(told)).not.toContain("4242");
});
