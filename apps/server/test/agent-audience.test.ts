import { afterEach, expect, test } from "bun:test";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp, type TestServer } from "./harness";

let t: TestServer;
afterEach(() => t.close());

type Created = { id: string; audience: { mode: string; userIds: string[]; roleIds: string[]; consultable: boolean } };

test("the agent's owner can edit its DM audience and members only see whether it takes them", async () => {
  t = await createTestServer();
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId } = await seedOrg(owner);
  const bia = await joinByInvitation(t, owner, orgId, "bia@example.com");
  const org = `/api/app/organizations/${orgId}`;
  const created = await owner(`${org}/agents`, { json: { name: "Ada", handle: "ada" } });
  expect(created.status).toBe(201);
  const agent = (await created.json()) as { id: string; dmAudience: unknown };
  expect(agent.dmAudience).toEqual({ mode: "inherit", userIds: [] });
  const path = `${org}/agents/${agent.id}`;
  const me = (await (await owner("/api/app/me")).json()) as { user: { id: string } };
  const dmAudience = { mode: "people", userIds: [me.user.id] };
  const patched = await owner(path, { method: "PATCH", json: { dmAudience } });
  expect(patched.status).toBe(200);
  expect(await patched.json()).toMatchObject({ dmAudience, dmAudienceAllows: true });
  const viewed = await bia(path);
  expect(viewed.status).toBe(200);
  const view = await viewed.json();
  expect(view).toMatchObject({ canTalk: true, dmAudienceAllows: false });
  expect(view).not.toHaveProperty("dmAudience");
});

test("Criar agente restricted to nobody yet: only its creator, never the whole workspace", async () => {
  t = await createTestServer();
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId } = await seedOrg(owner);
  await joinByInvitation(t, owner, orgId, "bia@example.com");
  const org = `/api/app/organizations/${orgId}`;

  const res = await owner(`${org}/agents`, {
    json: { name: "Rex", handle: "rex", audience: { mode: "people", userIds: [] } },
  });
  expect(res.status).toBe(201);
  const rex = (await res.json()) as Created;
  expect(rex.audience).toEqual({ mode: "people", userIds: [], roleIds: [], consultable: true });

  // Someone not in the workspace drops out of the list: restricted to nobody yet, as Rex.
  const dropped = await owner(`${org}/agents`, {
    json: { name: "Leo", handle: "leo", audience: { mode: "people", userIds: ["not-a-member"] } },
  });
  expect(dropped.status).toBe(201);
  expect(((await dropped.json()) as Created).audience).toEqual(rex.audience);

  // Its roles refused (not the workspace's): no agent is made (ADR 0085 addendum of 2026-11-17), so its handle stays
  // free for the next try.
  const refused = await owner(`${org}/agents`, {
    json: { name: "Max", handle: "max", audience: { mode: "people", userIds: [], roleIds: [crypto.randomUUID()] } },
  });
  expect(refused.status).toBe(400);
  const { agents } = (await (await owner(`${org}/agents`)).json()) as { agents: { handle: string }[] };
  expect(agents.map((a) => a.handle)).not.toContain("max");
  const again = await owner(`${org}/agents`, {
    json: { name: "Max", handle: "max", audience: { mode: "people", userIds: [] } },
  });
  expect(again.status).toBe(201);
  expect(((await again.json()) as Created).audience).toEqual(rex.audience);
});
