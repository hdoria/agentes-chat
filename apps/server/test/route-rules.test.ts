/**
 * Rules every route of the web app's API (`/api/app/*`) keeps, checked on every route the server registers rather
 * than route by route, so a new route is held to them the day it is added:
 *
 * - a request from another site never changes anything (CSRF: `requestOriginAllowed` in `routes/app/context.ts`);
 * - nobody without a session gets an answer, but for the few pages a signed-out app reads;
 * - someone outside a workspace gets nothing of it, nor any effect on it;
 * - no answer carries a provider key a workspace saved (ADR 0007).
 *
 * Requests carry an empty JSON body and made-up ids, so a route that checks its input before its caller answers 400
 * (or 415, for uploads): that proves nothing either way, and it is not counted as a failure.
 */
import { beforeAll, describe, expect, test } from "bun:test";
import { type Browser, browser, createTestServer, seedOrg, signUp, type TestServer } from "./harness";

const SAVED_KEY = "sk-ant-api-secret-9876";

/** What a signed-out app reads: how sign-in looks on this server, and the accounts this device holds (none). */
const SIGNED_OUT_PAGES = new Set(["GET /api/app/auth-config", "GET /api/app/device-accounts"]);

/**
 * Routes under a workspace that answer someone outside it, each with nothing of the workspace in the answer: a fixed
 * empty list for old phone builds, the server's own plugin catalog, calls on a server without them (the same
 * empty answer for everyone; with calls on, the membership check comes first), where the voice service can take an
 * agent to an outside meeting (none without calls), and the caller's own sessions in the apps they connected.
 */
const ANSWERS_ANYONE = new Set([
  "GET /api/app/organizations/:orgId/channel-categories",
  "GET /api/app/organizations/:orgId/plugins/catalog",
  "GET /api/app/organizations/:orgId/calls/available",
  "GET /api/app/organizations/:orgId/calls/live",
  "GET /api/app/organizations/:orgId/calls/presence",
  "GET /api/app/organizations/:orgId/meetings/ways",
  "GET /api/app/organizations/:orgId/coding-sessions",
]);

let t: TestServer;
let owner: Browser;
let outsider: Browser;
let routes: { method: string; path: string; key: string }[];
let fill: (path: string) => string;

beforeAll(async () => {
  t = await createTestServer({ env: { ALLOW_SIGNUP: "true" } });
  owner = browser(t);
  await signUp(owner, "ana@example.com");
  const seed = await seedOrg(owner);
  outsider = browser(t);
  await signUp(outsider, "bruno@example.com");
  await outsider("/api/app/organizations", { json: { name: "Beta", context: "Beta sells boats." } });

  const known: Record<string, string> = {
    orgId: seed.orgId,
    channelId: seed.channelId,
    agentId: seed.agentId,
    credentialId: seed.credentialId,
  };
  fill = (path) => path.replace(/:(\w+)(\{[^}]*\})?/g, (_, name: string) => known[name] ?? crypto.randomUUID());
  const registered = (t.app as unknown as { routes: { method: string; path: string }[] }).routes;
  const seen = new Set<string>();
  routes = [];
  for (const { method, path } of registered) {
    const key = `${method} ${path}`;
    if (!path.startsWith("/api/app/") || method === "ALL" || seen.has(key)) continue;
    seen.add(key);
    routes.push({ method, path, key });
  }
}, 60_000);

const changes = (method: string) => method !== "GET" && method !== "HEAD";
const send = (b: Browser, method: string, path: string) =>
  b(fill(path), changes(method) ? { method, json: {} } : { method });

describe("every /api/app route", () => {
  test("the sweep reaches the routes it means to", () => {
    expect(routes.length).toBeGreaterThan(900);
    expect(routes.filter((r) => r.path.includes(":orgId")).length).toBeGreaterThan(800);
  });

  test("refuses a change asked from another site", async () => {
    const elsewhere = browser(t, "https://elsewhere.example.com");
    await signUp(elsewhere, "eva@example.com");
    const letThrough: string[] = [];
    for (const r of routes.filter((r) => changes(r.method))) {
      const { status } = await send(elsewhere, r.method, r.path);
      if (status !== 403) letThrough.push(`${status} ${r.key}`);
    }
    expect(letThrough).toEqual([]);
  }, 120_000);

  test("answers nobody without a session, but the signed-out pages", async () => {
    const signedOut = browser(t);
    const answered: string[] = [];
    for (const r of routes) {
      const { status } = await send(signedOut, r.method, r.path);
      if (status < 300 && !SIGNED_OUT_PAGES.has(r.key)) answered.push(`${status} ${r.key}`);
    }
    expect(answered).toEqual([]);
  }, 120_000);

  test("gives someone outside a workspace nothing of it", async () => {
    const answered: string[] = [];
    for (const r of routes.filter((r) => r.path.includes(":orgId"))) {
      const { status } = await send(outsider, r.method, r.path);
      if (status < 300 && !ANSWERS_ANYONE.has(r.key)) answered.push(`${status} ${r.key}`);
    }
    expect(answered).toEqual([]);
  }, 120_000);

  test("never hands back a provider key the workspace saved", async () => {
    const showing: string[] = [];
    for (const r of routes.filter((r) => r.method === "GET")) {
      const res = await owner(fill(r.path));
      if ((await res.text()).includes(SAVED_KEY)) showing.push(r.key);
    }
    expect(showing).toEqual([]);
  }, 120_000);
});

test("removing someone from a workspace tells an outsider nothing of who belongs to it", async () => {
  const orgs = (await (await owner("/api/app/me")).json()) as { user: { id: string }; organizations: { id: string }[] };
  const orgId = orgs.organizations[0]?.id ?? "";
  const member = await outsider(`/api/app/organizations/${orgId}/members/${orgs.user.id}`, { method: "DELETE" });
  const nobody = await outsider(`/api/app/organizations/${orgId}/members/${crypto.randomUUID()}`, { method: "DELETE" });
  expect([member.status, nobody.status]).toEqual([403, 403]);
});
