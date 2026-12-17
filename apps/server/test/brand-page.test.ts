import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app";
import { BRAND_META, type BrandKit } from "../src/brand";
import { createTestServer, type TestServer } from "./harness";

/** ADR 0316: a server with a brand of its own says its name on the page it serves and in the manifest. */

const WEB = join(import.meta.dir, "../../web");
const KIT: BrandKit = {
  brand: { name: "Acme Chat", shortName: "Acme" },
  artDir: "/nowhere",
  art: new Set(),
  legal: { terms: {}, privacy: {} },
};

let t: TestServer | undefined;
const dirs: string[] = [];
afterEach(async () => {
  await t?.close();
  t = undefined;
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function app(brand?: BrandKit) {
  t = await createTestServer();
  const web = mkdtempSync(join(tmpdir(), "agentes-web-"));
  dirs.push(web);
  writeFileSync(join(web, "index.html"), readFileSync(join(WEB, "index.html"), "utf8"));
  writeFileSync(join(web, "manifest.webmanifest"), readFileSync(join(WEB, "public/manifest.webmanifest"), "utf8"));
  return createApp({
    edition: "selfhost",
    version: "test",
    modules: [],
    pingDatabase: async () => {},
    services: { db: t.db, auth: t.auth, config: t.config, adapters: t.adapters, ...(brand ? { brand } : {}) },
    webDir: web,
  });
}

const head = (page: string) => /<head>([\s\S]*?)<\/head>/.exec(page)?.[1] ?? "";

test("the page names the brand in its head and carries it first, for the app to read", async () => {
  const page = await (await (await app(KIT)).request("/org/x/home")).text();
  const top = head(page);
  expect(top.trimStart().startsWith(`<meta name="${BRAND_META}"`)).toBe(true);
  const meta = /<meta name="agentes-brand" content="([^"]*)"/.exec(top)?.[1] ?? "";
  expect(JSON.parse(meta.replaceAll("&quot;", '"'))).toEqual({ name: "Acme Chat", shortName: "Acme" });
  expect(top).toContain("<title>Acme Chat ·");
  expect(top).toContain('<meta property="og:site_name" content="Acme Chat" />');
  expect(top).toContain("Acme Chat didn't open");
  // Addresses and the storage keys the boot reads keep their names.
  expect(top).toContain("https://app.agentes.chat/og.png");
  expect(top).toContain('localStorage.getItem("agentes.theme")');
});

test("the installed app's name is the brand's", async () => {
  const res = await (await app(KIT)).request("/manifest.webmanifest");
  expect(res.headers.get("content-type")).toContain("application/manifest+json");
  const manifest = (await res.json()) as Record<string, unknown>;
  expect(manifest.name).toBe("Acme Chat");
  expect(manifest.short_name).toBe("Acme");
  expect(manifest.start_url).toBe("/");
});

test("with no brand, the page and the manifest are as built", async () => {
  const served = await app();
  const page = await (await served.request("/org/x/home")).text();
  expect(page).toBe(readFileSync(join(WEB, "index.html"), "utf8"));
  const manifest = await (await served.request("/manifest.webmanifest")).text();
  expect(manifest).toBe(readFileSync(join(WEB, "public/manifest.webmanifest"), "utf8"));
});
