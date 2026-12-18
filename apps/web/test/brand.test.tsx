import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { DEFAULT_BRAND, setBrand } from "@agenteschat/i18n/brand";
import { loadStrings } from "@agenteschat/i18n/load";
import { accentPalette, setBrandArt } from "@agenteschat/ui";
import { cleanup, render } from "@testing-library/react";
import { ProductAvatar } from "@/components/AgentAvatar";
import { productName } from "@/i18n";
import { keepBrandIcon, picksAppIcon } from "@/lib/app-icon";
import { readPageAccent, readPageArt, readPageBrand } from "@/lib/brand";
import { setBrandAccent } from "@/lib/theme";

/** ADR 0316: the page carries its server's brand, read before the app's words load. */

afterEach(() => {
  cleanup();
  setBrandArt(null);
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

  test("the art the server said it has, for the kit's logo", () => {
    withMeta('{"name":"Acme Chat","shortName":"Acme","art":["mark.svg","og.png"]}');
    expect(readPageArt()).toEqual({ name: "Acme Chat", mark: "/brand/mark.svg" });
  });

  test("no art under agentes.chat's own brand", () => {
    expect(readPageArt()).toBeNull();
  });

  test("under a brand this browser's pick of agentes.chat's icons is off", () => {
    expect(picksAppIcon()).toBe(true);
    keepBrandIcon();
    expect(picksAppIcon()).toBe(false);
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

describe("the brand's color", () => {
  const agentIn = (theme: "light" | "dark") => {
    document.documentElement.setAttribute("data-theme", theme);
    return getComputedStyle(document.documentElement).getPropertyValue("--agent").trim();
  };

  test("read from the meta, and none with no brand", () => {
    expect(readPageAccent()).toBeNull();
    withMeta('{"name":"Acme Chat","accent":"#E4572E"}');
    expect(readPageAccent()).toBe("#e4572e");
  });

  test("every page's accent in both themes, under a workspace's own", () => {
    setBrandAccent("#e4572e");
    const palette = accentPalette("#e4572e");
    expect(agentIn("light")).toBe(palette.light.agent);
    expect(agentIn("dark")).toBe(palette.dark.agent);
    document.documentElement.style.setProperty("--agent", "#123456");
    expect(agentIn("light")).toBe("#123456");
    document.documentElement.style.removeProperty("--agent");
    expect(agentIn("light")).toBe(palette.light.agent);
    setBrandAccent(null);
    expect(agentIn("light")).toBe("");
  });
});

describe("the product speaking as itself", () => {
  test("under a brand, its mark in the avatar's frame, never agentes.chat's agent", () => {
    setBrandArt({ name: "Acme Chat", mark: "/brand/mark.svg" });
    const { container } = render(<ProductAvatar size="lg" />);
    expect(container.innerHTML).toContain("/brand/mark.svg");
    expect(container.textContent).not.toContain("agentes");
  });

  test("agentes.chat's own agent with no brand", () => {
    const { container } = render(<ProductAvatar size="lg" />);
    expect(container.innerHTML).not.toContain("/brand/");
    expect(container.querySelector("svg, canvas, img")).not.toBeNull();
  });
});
