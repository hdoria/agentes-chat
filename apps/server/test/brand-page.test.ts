import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app";
import { BRAND_META, type BrandArt, type BrandKit } from "../src/brand";
import { createTestServer, type TestServer } from "./harness";

/** ADR 0316: a server with a brand of its own says its name and shows its art on the page, manifest and icons. */

const WEB = join(import.meta.dir, "../../web");
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

let t: TestServer | undefined;
const dirs: string[] = [];
afterEach(async () => {
  await t?.close();
  t = undefined;
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), "agentes-brand-"));
  dirs.push(dir);
  return dir;
};

/** A brand with the art files named, each written to its own folder. */
function kit(art: BrandArt[] = [], accent: string | null = null): BrandKit {
  const artDir = temp();
  for (const name of art) writeFileSync(join(artDir, name), name.endsWith(".svg") ? "<svg/>" : PNG);
  writeFileSync(join(artDir, "notes.txt"), "not art");
  const doc = (title: string) => ({
    title,
    summary: "Acme Ltd runs this server.",
    updated: "2026-12-17",
    sections: [{ id: "overview", heading: "1. Overview", blocks: ["Acme Ltd runs this server."] }],
  });
  return {
    brand: { name: "Acme Chat", shortName: "Acme" },
    accent,
    artDir,
    art: new Set(art),
    legal: { terms: { en: doc("Terms"), "pt-BR": doc("Termos") }, privacy: { en: doc("Privacy") } },
  };
}

async function app(brand?: BrandKit) {
  t = await createTestServer({ env: { PUBLIC_URL: "https://chat.acme.example" } });
  const web = temp();
  writeFileSync(join(web, "index.html"), readFileSync(join(WEB, "index.html"), "utf8"));
  writeFileSync(join(web, "manifest.webmanifest"), readFileSync(join(WEB, "public/manifest.webmanifest"), "utf8"));
  writeFileSync(join(web, "favicon.ico"), "agentes.chat's icon");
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
const carried = (top: string) =>
  JSON.parse((/<meta name="agentes-brand" content="([^"]*)"/.exec(top)?.[1] ?? "").replaceAll("&quot;", '"'));

test("the page names the brand in its head and carries it first, for the app to read", async () => {
  const page = await (await (await app(kit())).request("/org/x/home")).text();
  const top = head(page);
  expect(top.trimStart().startsWith(`<meta name="${BRAND_META}"`)).toBe(true);
  expect(carried(top)).toEqual({ name: "Acme Chat", shortName: "Acme", art: [] });
  expect(top).toContain("<title>Acme Chat ·");
  expect(top).toContain('<meta property="og:site_name" content="Acme Chat" />');
  expect(top).toContain("Acme Chat didn't open");
  // The boot's storage keys keep their names.
  expect(top).toContain('localStorage.getItem("agentes.theme")');
  // With no picture of its own a share card shows none, and the loading picture is not agentes.chat's.
  expect(top).not.toContain("og:image");
  expect(top).not.toContain("twitter:image");
  expect(page).toContain('<div class="boot" aria-hidden="true"><img src=""');
});

test("the brand's color rides in the same meta", async () => {
  const page = await (await (await app(kit([], "#e4572e"))).request("/")).text();
  expect(carried(head(page))).toEqual({ name: "Acme Chat", shortName: "Acme", art: [], accent: "#e4572e" });
});

test("the brand's art on the page, at /brand and at the root names browsers ask", async () => {
  const served = await app(kit(["favicon.svg", "apple-touch-icon.png", "mark.svg", "og.png", "icon-512.png"]));
  const page = await (await served.request("/org/x/home")).text();
  const top = head(page);
  expect(carried(top).art.sort()).toEqual([
    "apple-touch-icon.png",
    "favicon.svg",
    "icon-512.png",
    "mark.svg",
    "og.png",
  ]);
  expect(top).toContain('<link rel="icon" href="/brand/favicon.svg" />');
  expect(top).toContain('<link rel="apple-touch-icon" href="/brand/apple-touch-icon.png" />');
  expect(top).toContain('<meta property="og:image" content="https://chat.acme.example/brand/og.png"');
  expect(page).toContain('<img src="/brand/mark.svg"');

  const og = await served.request("/brand/og.png");
  expect(og.status).toBe(200);
  expect(og.headers.get("content-type")).toBe("image/png");
  expect((await served.request("/brand/mark.svg")).headers.get("content-type")).toBe("image/svg+xml");
  for (const path of ["/brand/notes.txt", "/brand/logo.svg", "/brand/..%2Fbrand.json"])
    expect({ path, status: (await served.request(path)).status }).toEqual({ path, status: 404 });

  expect(await (await served.request("/favicon.svg")).text()).toBe("<svg/>");
  // Not in the brand: nothing, never agentes.chat's file at that name.
  expect((await served.request("/favicon.ico")).status).toBe(404);
});

test("the installed app's name and icons are the brand's", async () => {
  const res = await (await app(kit(["icon-192.png", "icon-512.png"]))).request("/manifest.webmanifest");
  expect(res.headers.get("content-type")).toContain("application/manifest+json");
  const manifest = (await res.json()) as Record<string, unknown>;
  expect(manifest.name).toBe("Acme Chat");
  expect(manifest.short_name).toBe("Acme");
  expect(manifest.start_url).toBe("/");
  expect(manifest.icons).toEqual([
    { src: "/brand/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
    { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
  ]);
});

test("with no brand, the page, the manifest and the icons are as built", async () => {
  const served = await app();
  const page = await (await served.request("/org/x/home")).text();
  expect(page).toBe(readFileSync(join(WEB, "index.html"), "utf8"));
  const manifest = await (await served.request("/manifest.webmanifest")).text();
  expect(manifest).toBe(readFileSync(join(WEB, "public/manifest.webmanifest"), "utf8"));
  expect(await (await served.request("/favicon.ico")).text()).toBe("agentes.chat's icon");
  // No brand, no /brand: the path is the app's like any other.
  expect((await served.request("/brand/og.png")).headers.get("content-type")).toStartWith("text/html");
});

test("the operator's terms and privacy policy, and the sign-in screens linking to them", async () => {
  const served = await app(kit());
  const instance = (await (await served.request("/api/instance")).json()) as { legal: boolean };
  expect(instance.legal).toBe(true);
  const terms = (await (await served.request("/api/legal/terms?locale=pt-BR")).json()) as { title: string };
  expect(terms.title).toBe("Termos");
  const privacy = (await (await served.request("/api/legal/privacy?locale=pt-BR")).json()) as { title: string };
  expect(privacy.title).toBe("Privacy");
  expect((await served.request("/api/legal/cookies")).status).toBe(400);
  const config = (await (await served.request("/api/app/auth-config")).json()) as Record<string, unknown>;
  expect(config.termsUrl).toBe("https://chat.acme.example/terms");
  expect(config.privacyUrl).toBe("https://chat.acme.example/privacy");
});

test("no brand: no documents of its own, and no legal links unless set", async () => {
  const served = await app();
  expect(((await (await served.request("/api/instance")).json()) as { legal: boolean }).legal).toBe(false);
  expect((await served.request("/api/legal/terms")).status).toBe(404);
  const config = (await (await served.request("/api/app/auth-config")).json()) as Record<string, unknown>;
  expect(config.termsUrl).toBeNull();
});
