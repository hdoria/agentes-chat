import { afterEach, expect, test } from "bun:test";
import { schema } from "@agenteschat/db";
import { caches, enableCaches } from "@agenteschat/engine";
import { browser, createTestServer, signUp, type TestServer } from "./harness";

let t: TestServer | undefined;
afterEach(async () => {
  enableCaches(false);
  await t?.close();
  t = undefined;
});

type SessionHook = (row: unknown, context: null) => Promise<void>;

// Guards 12aa698d05. Better Auth's update of many sessions at once hands the hook a count, not a row, and a hook may
// get no row at all: no token says which kept session changed, so all of them must go. Reading `.token` off the count
// forgot none, and a revoked session kept answering from the cache.
test("a session hook with no single row forgets every kept session", async () => {
  const server = await createTestServer();
  t = server;
  enableCaches();
  const hooks = server.auth.options.databaseHooks?.session;
  const update = hooks?.update?.after as unknown as SessionHook;
  const remove = hooks?.delete?.after as unknown as SessionHook;

  const ana = browser(server);
  await signUp(ana, "ana@example.com");
  expect((await ana("/api/app/me")).status).toBe(200);

  // The rows change behind the cache's back, as an update of many does; the kept copy still answers until a hook runs.
  await server.db.delete(schema.sessions);
  expect((await ana("/api/app/me")).status).toBe(200);
  await update(3, null);
  expect((await ana("/api/app/me")).status).toBe(401);

  // The same for a delete hook that gets nothing.
  caches.sessions.clear();
  const again = browser(server);
  const signIn = await again("/api/auth/sign-in/email", {
    json: { email: "ana@example.com", password: "correct horse battery" },
  });
  expect(signIn.status).toBe(200);
  expect((await again("/api/app/me")).status).toBe(200);
  await server.db.delete(schema.sessions);
  expect((await again("/api/app/me")).status).toBe(200);
  await remove(null, null);
  expect((await again("/api/app/me")).status).toBe(401);
});
