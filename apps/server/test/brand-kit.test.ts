import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BrandKitError, brandLegal, loadBrandKit } from "../src/brand";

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
    writeFileSync(full, typeof body === "string" ? body : JSON.stringify(body));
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
