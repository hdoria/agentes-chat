import { afterEach, describe, expect, test } from "bun:test";
import { and, eq, schema } from "@agenteschat/db";
import {
  addChannelMember,
  editAgent,
  insertMessage,
  listMessages,
  listRoles,
  openDm,
  openPersonAgentDm,
  postPersonMessage,
  updateOrgSettings,
} from "../src";
import { addMember, everyoneWithout, type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const post = (userId: string, channelId: string, body: string) =>
  postPersonMessage({ db: f.db, pubsub: f.pubsub }, userId, f.org.id, channelId, { body });

describe("`dm_agents`: writing to agents in DMs (ADR 0085 addendum of 2026-12-02)", () => {
  test("a selected person can write to the agent in DM while the rest can still call it in a channel", async () => {
    f = await setup();
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    const old = await openDm(f.db, bia.id, f.org.id, { agentId: f.agent.id });
    await post(bia.id, old.id, "antes");
    await editAgent({ db: f.db }, f.owner.id, f.org.id, f.agent.id, {
      dmAudience: { mode: "people", userIds: [f.owner.id] },
    });
    await expect(post(bia.id, old.id, "depois")).rejects.toMatchObject({ code: "audience.agent_no_dm" });
    expect((await listMessages(f.db, bia.id, f.org.id, old.id)).map((m) => m.body)).toEqual(["antes"]);
    const dm = await openDm(f.db, f.owner.id, f.org.id, { agentId: f.agent.id });
    expect((await post(f.owner.id, dm.id, "oi")).body).toBe("oi");
    await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { userId: bia.id });
    const channel = await post(bia.id, f.general.id, `@${f.agent.handle} oi`);
    expect(channel.body).toBe(`@${f.agent.handle} oi`);
  });

  test("closing DMs affects the owner too, while an agent's notices still arrive", async () => {
    f = await setup();
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    await editAgent({ db: f.db }, f.owner.id, f.org.id, f.agent.id, {
      dmAudience: { mode: "none", userIds: [] },
    });
    await expect(openDm(f.db, f.owner.id, f.org.id, { agentId: f.agent.id })).rejects.toMatchObject({
      code: "audience.agent_no_dm",
    });
    const dm = await openPersonAgentDm(f.db, f.org.id, bia.id, f.agent.id);
    await insertMessage(f.db, {
      orgId: f.org.id,
      channelId: dm.id,
      author: { type: "agent", agentId: f.agent.id, runId: null, hop: 0, stretchId: null },
      body: "Aviso",
    });
    expect((await listMessages(f.db, bia.id, f.org.id, dm.id)).map((m) => m.body)).toEqual(["Aviso"]);
    await expect(post(bia.id, dm.id, "valeu")).rejects.toMatchObject({ code: "audience.agent_no_dm" });
    await editAgent({ db: f.db }, f.owner.id, f.org.id, f.agent.id, {
      dmAudience: { mode: "inherit", userIds: [] },
    });
    expect((await post(bia.id, dm.id, "valeu")).body).toBe("valeu");
  });

  test("the agent's DM list cannot grant the workspace's DM permission", async () => {
    f = await setup();
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    const dmAudience = { mode: "people" as const, userIds: [bia.id] };
    await expect(editAgent({ db: f.db }, bia.id, f.org.id, f.agent.id, { dmAudience })).rejects.toMatchObject({
      name: "ForbiddenError",
    });
    await editAgent({ db: f.db }, f.owner.id, f.org.id, f.agent.id, { dmAudience });
    await everyoneWithout(f.db, f.org.id, "dm_agents");
    await expect(openDm(f.db, bia.id, f.org.id, { agentId: f.agent.id })).rejects.toMatchObject({
      code: "audience.no_dm",
    });
  });

  test("a new workspace's everyone holds it, so DMs with agents work as before", async () => {
    f = await setup();
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    const dm = await openDm(f.db, bia.id, f.org.id, { agentId: f.agent.id });
    expect((await post(bia.id, dm.id, "oi")).body).toBe("oi");
  });

  test("without it: no new DM, no message in an old one, the old one stays readable", async () => {
    f = await setup();
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    const old = await openDm(f.db, bia.id, f.org.id, { agentId: f.agent.id });
    await post(bia.id, old.id, "antes");
    await everyoneWithout(f.db, f.org.id, "dm_agents");

    await expect(post(bia.id, old.id, "depois")).rejects.toMatchObject({
      name: "ForbiddenError",
      code: "audience.no_dm",
      params: { agentId: f.agent.id, agentName: f.agent.name },
    });
    expect((await openDm(f.db, bia.id, f.org.id, { agentId: f.agent.id })).id).toBe(old.id);
    expect((await listMessages(f.db, bia.id, f.org.id, old.id)).map((m) => m.body)).toEqual(["antes"]);

    const caio = await addMember(f.db, f.org.id, "member", "caio");
    await expect(openDm(f.db, caio.id, f.org.id, { agentId: f.agent.id })).rejects.toMatchObject({
      code: "audience.no_dm",
    });
    // DMs between people are untouched.
    const people = await openDm(f.db, bia.id, f.org.id, { userId: caio.id });
    expect((await post(bia.id, people.id, "oi")).body).toBe("oi");
  });

  test("agents still write to them, and admins and owners always hold it", async () => {
    f = await setup();
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    const ana = await addMember(f.db, f.org.id, "admin", "ana");
    await everyoneWithout(f.db, f.org.id, "dm_agents");

    const sent = await openPersonAgentDm(f.db, f.org.id, bia.id, f.agent.id);
    await insertMessage(f.db, {
      orgId: f.org.id,
      channelId: sent.id,
      author: { type: "agent", agentId: f.agent.id, runId: null, hop: 0, stretchId: null },
      body: "Aviso para todos",
    });
    expect((await listMessages(f.db, bia.id, f.org.id, sent.id)).map((m) => m.body)).toEqual(["Aviso para todos"]);
    await expect(post(bia.id, sent.id, "valeu")).rejects.toMatchObject({ code: "audience.no_dm" });

    for (const who of [ana.id, f.owner.id]) {
      const dm = await openDm(f.db, who, f.org.id, { agentId: f.agent.id });
      expect((await post(who, dm.id, "oi")).body).toBe("oi");
    }
  });

  test("the right hand is never covered", async () => {
    f = await setup({ rightHand: true });
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    await everyoneWithout(f.db, f.org.id, "dm_agents");
    const [hand] = await f.db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(and(eq(schema.agents.orgId, f.org.id), eq(schema.agents.builtin, "right_hand")));
    if (!hand) throw new Error("no right hand");
    const dm = await openDm(f.db, bia.id, f.org.id, { agentId: hand.id });
    expect((await post(bia.id, dm.id, "oi")).body).toBe("oi");
  });

  test("a personal workspace's roles screen leaves the row out", async () => {
    f = await setup();
    const keysOf = async () => (await listRoles(f.db, f.owner.id, f.org.id)).areas.flatMap((a) => a.keys);
    expect(await keysOf()).toContain("dm_agents");
    await updateOrgSettings(f.db, f.owner.id, f.org.id, { mode: "personal" });
    expect(await keysOf()).not.toContain("dm_agents");
  });
});
