import { describe, expect, test } from "bun:test";
import {
  APP_SHORT_NAME_KEYS,
  applyBrand,
  BRAND_KEPT_KEYS,
  type Brand,
  brandDeep,
  brandOf,
  brandText,
  DEFAULT_BRAND,
  FULL_NAME,
  SHORT_NAME,
  SHORT_NAME_KEYS,
} from "../src/brand";
import { en, STRINGS } from "../src/index";
import type { LocaleStrings } from "../src/plurals";

const ACME: Brand = { name: "Acme Chat", shortName: "Acme" };

/** Every string of a language with its dotted key. */
function leaves(tree: LocaleStrings, prefix = ""): [string, string][] {
  return Object.entries(tree).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return typeof value === "string" ? [[path, value] as [string, string]] : leaves(value, path);
  });
}

const baseKey = (path: string) => path.replace(/_(zero|one|two|few|many|other|female|male)$/, "");
const kept = (path: string) => (BRAND_KEPT_KEYS as readonly string[]).includes(baseKey(path));
const short = (path: string) => (SHORT_NAME_KEYS as readonly string[]).includes(baseKey(path));
const placeholders = (text: string) => [...text.matchAll(/\{\{\s*\w+\s*\}\}|<\/?\w+\s*\/?>/g)].map((m) => m[0]).sort();

describe("brandText", () => {
  test("replaces the name and keeps addresses and emails", () => {
    expect(brandText("Open agentes.chat.", ACME)).toBe("Open Acme Chat.");
    expect(brandText("agentes.chat's team", ACME)).toBe("Acme Chat's team");
    expect(brandText("See https://app.agentes.chat/x and docs.agentes.chat", ACME)).toBe(
      "See https://app.agentes.chat/x and docs.agentes.chat",
    );
    expect(brandText("Write to legal@agentes.chat.", ACME)).toBe("Write to legal@agentes.chat.");
    expect(brandText("agentes.chat/download", ACME)).toBe("agentes.chat/download");
  });

  test("the short name only when asked, and never inside technical names", () => {
    expect(brandText("Open agentes", ACME)).toBe("Open agentes");
    expect(brandText("Open agentes", ACME, true)).toBe("Open Acme");
    expect(brandText("run agentes-runner in ~/.agentes", ACME, true)).toBe("run agentes-runner in ~/.agentes");
    expect(brandText("the user agentes_leitura", ACME, true)).toBe("the user agentes_leitura");
  });

  test("the default brand changes nothing", () => {
    expect(brandText("Open agentes.chat", DEFAULT_BRAND, true)).toBe("Open agentes.chat");
  });
});

describe("brandDeep", () => {
  test("strings, lists, records and what functions return; other values as they are", () => {
    const words = {
      subject: "Welcome to agentes.chat",
      parts: ["agentes.chat", { b: "agentes.chat" }],
      invited: (who: string) => [`${who} invited you to agentes.chat`],
      when: new Date(0),
      count: 3,
    };
    const branded = brandDeep(words, ACME);
    expect(branded.subject).toBe("Welcome to Acme Chat");
    expect(branded.parts).toEqual(["Acme Chat", { b: "Acme Chat" }]);
    expect(branded.invited("ana@agentes.chat")).toEqual(["ana@agentes.chat invited you to Acme Chat"]);
    expect(branded.when).toBe(words.when);
    expect(branded.count).toBe(3);
    expect(brandDeep(words, DEFAULT_BRAND)).toBe(words);
  });
});

describe("brandOf", () => {
  test("no name is the default brand; no short name is the name", () => {
    expect(brandOf(undefined)).toBe(DEFAULT_BRAND);
    expect(brandOf("  ")).toBe(DEFAULT_BRAND);
    expect(brandOf("Acme")).toEqual({ name: "Acme", shortName: "Acme" });
    expect(brandOf("Acme Chat", "Acme")).toEqual(ACME);
  });
});

describe("applyBrand over every language", () => {
  const enKeys = new Set(leaves(en).map(([path]) => baseKey(path)));

  test("the default brand returns the very same strings", () => {
    for (const strings of Object.values(STRINGS)) expect(applyBrand(strings, DEFAULT_BRAND)).toBe(strings);
  });

  test("every listed key exists in English", () => {
    for (const key of [...APP_SHORT_NAME_KEYS, ...BRAND_KEPT_KEYS])
      expect({ key, found: enKeys.has(key) }).toEqual({ key, found: true });
  });

  test("an English string that names the product short is on a list", () => {
    const unlisted = leaves(en)
      .filter(([path, text]) => new RegExp(SHORT_NAME.source, "u").test(text) && !short(path) && !kept(path))
      .map(([path]) => path);
    expect(unlisted).toEqual([]);
  });

  for (const [code, strings] of Object.entries(STRINGS)) {
    test(`${code}: no product name left outside addresses and kept keys, placeholders intact`, () => {
      const branded = new Map(leaves(applyBrand(strings, ACME)));
      const left: string[] = [];
      const broken: string[] = [];
      for (const [path, text] of leaves(strings)) {
        const now = branded.get(path) ?? "";
        if (!kept(path) && now.match(FULL_NAME)) left.push(path);
        if (placeholders(now).join() !== placeholders(text).join()) broken.push(path);
        if (kept(path) && now !== text) broken.push(path);
      }
      expect({ left, broken }).toEqual({ left: [], broken: [] });
    });

    test(`${code}: a short-name key renames the product as often as English does, never the word for agents`, () => {
      const english = new Map(leaves(en));
      const off: string[] = [];
      for (const [path, text] of leaves(strings)) {
        if (!short(path)) continue;
        const mine = text.match(SHORT_NAME)?.length ?? 0;
        const theirs =
          english.get(baseKey(path))?.match(SHORT_NAME)?.length ?? english.get(path)?.match(SHORT_NAME)?.length ?? 0;
        if (mine > theirs) off.push(`${path}: ${mine} > ${theirs}`);
      }
      expect(off).toEqual([]);
    });
  }
});
