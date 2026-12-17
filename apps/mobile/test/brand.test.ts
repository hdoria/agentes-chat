import { afterEach, describe, expect, test } from "bun:test";
import { resources } from "@agenteschat/i18n";
import { DEFAULT_BRAND, FULL_NAME, PHONE_SHORT_NAME_KEYS, setBrand } from "@agenteschat/i18n/brand";
import { featureKeysEn } from "../src/features/i18n/keys.en";
import { mobileEn } from "../src/i18n/keys.en";
import { withMobileKeys } from "../src/i18n/merge";

/** ADR 0316: the phone app built as a brand of its own says its name in the shared strings and its own. */

afterEach(() => setBrand(DEFAULT_BRAND));

const at = (tree: unknown, path: string): unknown =>
  path.split(".").reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], tree);

/** Every string under `tree`. */
const leaves = (tree: unknown): string[] =>
  typeof tree === "string"
    ? [tree]
    : tree && typeof tree === "object"
      ? Object.values(tree as Record<string, unknown>).flatMap(leaves)
      : [];

describe("the phone's brand", () => {
  test("every short-name key of the phone's own strings exists", () => {
    for (const key of PHONE_SHORT_NAME_KEYS) {
      const found = typeof at(mobileEn, key) === "string" || typeof at(featureKeysEn, key) === "string";
      expect({ key, found }).toEqual({ key, found: true });
    }
  });

  test("the shared strings and the app's own say the brand, the short name only under its keys", () => {
    setBrand({ name: "Acme Chat", shortName: "Acme" });
    const en = withMobileKeys({ en: resources.en }, { en: featureKeysEn }).en?.translation as Record<string, unknown>;
    expect(at(en, "app.name")).toBe("Acme");
    expect(String(at(en, "mobile.auth.server.appTooOld"))).toContain("Acme app");
    expect(String(at(en, "mobile.dashboards.widget.screenIos"))).toContain("Search for Acme");
    const left = leaves(at(en, "mobile")).filter((text) => new RegExp(FULL_NAME.source, "u").test(text));
    expect(left).toEqual([]);
  });

  test("agentes.chat's own build is as written", () => {
    const en = withMobileKeys({ en: resources.en }, { en: featureKeysEn }).en?.translation as Record<string, unknown>;
    expect(at(en, "app.name")).toBe("agentes");
    expect(String(at(en, "mobile.auth.server.appTooOld"))).toContain("agentes app");
  });
});
