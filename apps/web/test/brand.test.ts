import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { DEFAULT_BRAND, setBrand } from "@agenteschat/i18n/brand";
import { loadStrings } from "@agenteschat/i18n/load";
import { productName } from "@/i18n";
import { readPageBrand } from "@/lib/brand";

/** ADR 0316: the page carries its server's brand, read before the app's words load. */

afterEach(() => {
  setBrand(DEFAULT_BRAND);
  document.head.innerHTML = "";
});

const withMeta = (content: string) => {
  const meta = document.createElement("meta");
  meta.name = "agentes-brand";
  meta.setAttribute("content", content);
  document.head.append(meta);
};

describe("the page's brand", () => {
  test("read from the meta the server wrote", () => {
    withMeta('{"name":"Acme Chat","shortName":"Acme"}');
    expect(readPageBrand()).toEqual({ name: "Acme Chat", shortName: "Acme" });
  });

  test("no meta, or a broken one, is agentes.chat", () => {
    expect(readPageBrand()).toBe(DEFAULT_BRAND);
    withMeta("{not json");
    expect(readPageBrand()).toBe(DEFAULT_BRAND);
  });

  test("the strings a language loads with and the product's name follow it", async () => {
    setBrand({ name: "Acme Chat", shortName: "Acme" });
    const en = await loadStrings.en();
    expect((en.app as Record<string, string>).name).toBe("Acme");
    expect(productName()).toBe("Acme Chat");
    setBrand(DEFAULT_BRAND);
    expect(((await loadStrings.en()).app as Record<string, string>).name).toBe("agentes");
  });
});
