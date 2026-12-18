import { afterEach, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import {
  type ConnectorDeps,
  connectionViewFor,
  createApiKeyConnection,
  listAudit,
  listCustomServers,
  orgToolCatalog,
  recordAudit,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(() => f?.close());

const ACCOUNT = "walter@example.com";

const depsOf = (fx: Fixture): ConnectorDeps => ({
  db: fx.db,
  keyWrappers: [fx.keyWrapper],
  publicUrl: "https://chat.example.com",
});

// Guards 6747a5ed3c. A personal connection's default name holds the account its sign-in reached
// ("Linear (walter@example.com)"). Its address and account are its person's alone, so everyone else must read the
// service only, on every list that shows it: the connection's own view, the tool catalog, the custom servers and the
// audit log. The name alone used to pass through untouched and leak the account it was meant to hide.
test("others read a personal connection's default name as the service alone, everywhere it is listed", async () => {
  f = await setup();
  const walter = await addMember(f.db, f.org.id, "member", "walter");
  const mine = await createApiKeyConnection(depsOf(f), walter.id, f.org.id, {
    connector: "linear",
    apiKey: "lin_api_FAKE_walter_1234",
    personal: true,
  });
  const [linear] = await f.db
    .update(schema.connectorConnections)
    .set({ label: `Linear (${ACCOUNT})`, accountLabel: ACCOUNT })
    .where(eq(schema.connectorConnections.id, mine.id))
    .returning();
  if (!linear) throw new Error("no connection");
  const [custom] = await f.db
    .insert(schema.connectorConnections)
    .values({
      orgId: f.org.id,
      connector: "custom:crm",
      label: `CRM (${ACCOUNT})`,
      serverUrl: "https://crm.example.com/mcp",
      authType: "api_key",
      toolPrefix: "crm",
      ownerUserId: walter.id,
      createdByUserId: walter.id,
      accountLabel: ACCOUNT,
    })
    .returning();
  if (!custom) throw new Error("no custom server");
  await recordAudit(f.db, {
    orgId: f.org.id,
    actor: { type: "person", id: walter.id },
    action: "connector.custom_connected",
    target: { type: "connector_connection", id: custom.id },
    details: {
      serverUrl: "crm.example.com",
      authType: "api_key",
      label: custom.label,
      account: ACCOUNT,
      personal: true,
    },
  });

  // Its person reads the whole name.
  expect(connectionViewFor(linear, walter.id).label).toBe(`Linear (${ACCOUNT})`);

  // Anyone else, the workspace's owner included, reads the service alone.
  expect(connectionViewFor(linear, f.owner.id).label).toBe("Linear");
  const catalog = await orgToolCatalog(f.db, f.org.id, { viewer: f.owner.id });
  expect(catalog.find((c) => c.connectionId === mine.id)?.label).toBe("Linear");
  const servers = await listCustomServers(f.db, f.owner.id, f.org.id, { others: true });
  expect(servers.find((s) => s.id === custom.id)?.label).toBe("CRM");
  const audit = await listAudit(f.db, f.owner.id, f.org.id);
  const line = audit.rows.find((r) => r.action === "connector.custom_connected");
  expect(line?.details.label).toBe("CRM");
  expect(JSON.stringify([catalog, servers, audit.rows])).not.toContain(ACCOUNT);
});
