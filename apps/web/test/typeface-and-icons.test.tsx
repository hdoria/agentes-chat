import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { setIconSet } from "@agenteschat/ui";
import { act, cleanup, render } from "@testing-library/react";
import { STORAGE_KEYS } from "@/lib/storage";
import { ThemeProvider, useTheme } from "@/lib/theme";

const INDEX = readFileSync(join(import.meta.dir, "../index.html"), "utf8");
const root = () => document.documentElement;

afterEach(() => {
  cleanup();
  localStorage.clear();
  delete root().dataset.typeface;
  setIconSet("own");
});

/** index.html's first inline script (the theme, before the first paint) against a browser that kept `stored`. */
function bootWith(stored: Record<string, string>) {
  const doc = new DOMParser().parseFromString(INDEX, "text/html");
  const script = doc.querySelector("script:not([src])")?.textContent ?? "";
  const html = { dataset: {} as Record<string, string> };
  new Function("document", "localStorage", "matchMedia", script)(
    { documentElement: html },
    { getItem: (key: string) => stored[key] ?? null },
    () => ({ matches: false }),
  );
  return html.dataset;
}

describe("the faces and the icons picked in Settings › Appearance (ADR 0312)", () => {
  test("the boot script keeps the app's own unless one was picked", () => {
    expect(bootWith({})).toEqual({ theme: "light" });
    expect(bootWith({ [STORAGE_KEYS.typeface]: "inter", [STORAGE_KEYS.iconSet]: "phosphor" })).toEqual({
      theme: "light",
      typeface: "inter",
      icons: "phosphor",
    });
    // A value this build doesn't know is the app's own.
    expect(bootWith({ [STORAGE_KEYS.typeface]: "other", [STORAGE_KEYS.iconSet]: "other" })).toEqual({ theme: "light" });
  });

  test("a pick lays its attribute on <html> and is kept; the app's own takes both away", () => {
    let theme: ReturnType<typeof useTheme> | undefined;
    function Probe() {
      theme = useTheme();
      return null;
    }
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(theme?.typeface).toBe("own");
    expect(theme?.iconSet).toBe("own");
    expect(root().dataset.typeface).toBeUndefined();
    expect(root().dataset.icons).toBeUndefined();

    act(() => theme?.setTypeface("inter"));
    act(() => theme?.setIcons("phosphor"));
    expect(root().dataset.typeface).toBe("inter");
    expect(root().dataset.icons).toBe("phosphor");
    expect(localStorage.getItem(STORAGE_KEYS.typeface)).toBe("inter");
    expect(localStorage.getItem(STORAGE_KEYS.iconSet)).toBe("phosphor");

    act(() => theme?.setTypeface("own"));
    act(() => theme?.setIcons("own"));
    expect(root().dataset.typeface).toBeUndefined();
    expect(root().dataset.icons).toBeUndefined();
    expect(localStorage.getItem(STORAGE_KEYS.typeface)).toBeNull();
    expect(localStorage.getItem(STORAGE_KEYS.iconSet)).toBeNull();
  });
});
