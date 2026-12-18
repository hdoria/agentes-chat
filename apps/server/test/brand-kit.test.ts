import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BrandKitError, brandEmail, brandLegal, loadBrandKit, pngSize } from "../src/brand";

const doc = (title: string) => ({
  title,
  summary: "What this covers.",
  updated: "2026-12-17",
  sections: [{ id: "overview", heading: "1. Overview", blocks: ["Acme Ltd runs this server.", { list: ["one"] }] }],
});

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A brand folder with the files given, by path inside it (objects are written as JSON). */
function kit(files: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), "brand-kit-"));
  made.push(dir);
  for (const [path, body] of Object.entries(files)) {
    const full = join(dir, path);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, typeof body === "string" || body instanceof Uint8Array ? body : JSON.stringify(body));
  }
  return dir;
}

const complete = {
  "brand.json": { name: "Acme Chat", shortName: "Acme", operator: { name: "Acme Ltd" } },
  "art/logo.svg": "<svg/>",
  "art/notes.txt": "not art",
  "legal/terms.en.json": doc("Terms"),
  "legal/privacy.en.json": doc("Privacy"),
  "legal/privacy.pt-BR.json": doc("Privacidade"),
};

describe("loadBrandKit", () => {
  test("reads the name, the art it holds and the legal texts by language", () => {
    const loaded = loadBrandKit(kit(complete));
    expect(loaded.brand).toEqual({ name: "Acme Chat", shortName: "Acme" });
    expect([...loaded.art]).toEqual(["logo.svg"]);
    expect(Object.keys(loaded.legal.terms)).toEqual(["en"]);
    expect(Object.keys(loaded.legal.privacy).sort()).toEqual(["en", "pt-BR"]);
  });

  test("a short name left out is the name", () => {
    expect(loadBrandKit(kit({ ...complete, "brand.json": { name: "PopOS" } })).brand).toEqual({
      name: "PopOS",
      shortName: "PopOS",
    });
  });

  test("the brand's color, as every workspace's until it picks one", () => {
    const at = (accent: unknown) => kit({ ...complete, "brand.json": { name: "Acme Chat", accent } });
    expect(loadBrandKit(kit(complete)).accent).toBeNull();
    expect(loadBrandKit(at("#E4572E")).accent).toBe("#e4572e");
    expect(() => loadBrandKit(at("orange"))).toThrow(/brand\.json: accent a color as "#rrggbb"/);
  });

  test("a brand without the operator's terms or privacy policy refuses to load", () => {
    const { "legal/terms.en.json": _, ...noTerms } = complete;
    expect(() => loadBrandKit(kit(noTerms))).toThrow(/needs terms\.<language>\.json/);
  });

  test("every problem is named at once", () => {
    const dir = kit({
      "brand.json": { name: "" },
      "legal/terms.en.json": "{ not json",
      "legal/privacy.xx.json": doc("Privacy"),
    });
    let message = "";
    try {
      loadBrandKit(dir);
    } catch (error) {
      expect(error).toBeInstanceOf(BrandKitError);
      message = (error as Error).message;
    }
    expect(message).toContain("brand.json: name");
    expect(message).toContain("terms.en.json");
    expect(message).toContain("xx is not a language");
    expect(message).toContain("needs privacy.<language>.json");
  });

  test("a legal document out of shape is refused", () => {
    const bad = { ...doc("Terms"), updated: "yesterday", sections: [] };
    expect(() => loadBrandKit(kit({ ...complete, "legal/terms.en.json": bad }))).toThrow(/terms\.en\.json: updated/);
  });

  test("a missing folder or brand.json says so", () => {
    expect(() => loadBrandKit(join(tmpdir(), "no-such-brand-folder"))).toThrow(/is not a folder/);
    const { "brand.json": _, ...noBrand } = complete;
    expect(() => loadBrandKit(kit(noBrand))).toThrow(/brand\.json is missing/);
  });
});

describe("brandLegal", () => {
  test("the language asked, else English, else the brand's first", () => {
    const loaded = loadBrandKit(kit(complete));
    expect(brandLegal(loaded, "privacy", "pt-BR").title).toBe("Privacidade");
    expect(brandLegal(loaded, "privacy", "ja").title).toBe("Privacy");
    expect(brandLegal(loaded, "terms", "pt-BR").title).toBe("Terms");
  });
});

/** A PNG's signature and header with the given size: all `pngSize` reads. */
function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

describe("the brand's email logo", () => {
  test("a PNG's size from its header, nothing for anything else", () => {
    expect(pngSize(png(346, 72))).toEqual({ width: 346, height: 72 });
    expect(pngSize(new TextEncoder().encode("<svg/>"))).toBeNull();
  });

  test("drawn 36 high, narrower where it would pass 240 wide", async () => {
    const at = (w: number, h: number) =>
      brandEmail(loadBrandKit(kit({ ...complete, "art/email-logo.png": png(w, h) })), "https://chat.acme.example");
    expect((await at(346, 72)).logo).toMatchObject({
      width: 173,
      height: 36,
      src: "https://chat.acme.example/brand/email-logo.png",
    });
    expect((await at(1200, 60)).logo).toMatchObject({ width: 240, height: 12 });
  });

  test("no logo, or one that isn't a PNG, leaves the name in words", async () => {
    expect(await brandEmail(loadBrandKit(kit(complete)), "https://x.example")).toEqual({
      name: "Acme Chat",
      logo: null,
    });
    const svg = loadBrandKit(kit({ ...complete, "art/email-logo.png": "<svg/>" }));
    expect((await brandEmail(svg, "https://x.example")).logo).toBeNull();
  });
});
