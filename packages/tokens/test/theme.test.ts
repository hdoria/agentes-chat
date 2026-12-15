import { describe, expect, test } from "bun:test";
import { contrastRatio } from "../src/accent";
import { isHex, over, toHex } from "../src/color";
import {
  DERIVED,
  parseTheme,
  THEME_ROLES,
  type Theme,
  type ThemeScheme,
  themeScheme,
  themeStylesheet,
  themeVars,
} from "../src/theme";
import { BUILT_IN_THEMES } from "../src/themes";

const SOURCE = new URL("../../ui/src/styles/tokens.css", import.meta.url).pathname;
const css = (await Bun.file(SOURCE).text()).replace(/\/\*[\s\S]*?\*\//g, "");
const block = (selector: string) => {
  const body = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].find((m) => (m[1] ?? "").includes(selector))?.[2] ?? "";
  return new Map([...body.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)].map((d) => [d[1] ?? "", (d[2] ?? "").trim()]));
};
const TOKENS: Record<ThemeScheme, Map<string, string>> = {
  light: block('[data-theme="light"]'),
  dark: block('[data-theme="dark"]'),
};
/** Shadows and presses: not one color, so a theme leaves them to the design system. A message's bubble and keys, and a
 * field's rim, light and shade, are made of roles (`--sunken`, `--raised`) or a see-through white or black that holds
 * on any page of their mode, so a theme leaves them be. */
const NOT_ROLES = [
  "e1",
  "e2",
  "e3",
  "top",
  "chosen-press",
  "msg-bubble",
  "msg-key",
  "msg-key-lift",
  "field-line",
  "field-highlight",
  "field-shade",
];
/** tokens.css's "rgba(r, g, b, a)" or "#rrggbb" as hex. */
const plain = (value: string) => {
  const rgba = /^rgba\(([^)]*)\)$/.exec(value)?.[1];
  if (!rgba) return value;
  const [r, g, b, a] = rgba.split(",").map(Number) as [number, number, number, number];
  return toHex([r, g, b, a]);
};
const channel = (hex: string, at: number) => Number.parseInt(hex.slice(at, at + 2), 16);

describe("a theme's roles are the design system's colors", () => {
  test("every role is a custom property of both modes in tokens.css, and every color there is a role", () => {
    for (const scheme of ["light", "dark"] as const) {
      expect(THEME_ROLES.filter((r) => !TOKENS[scheme].has(r) && !(r === "chosen-bg"))).toEqual([]);
      expect(
        [...TOKENS[scheme].keys()].filter((k) => !NOT_ROLES.includes(k) && !THEME_ROLES.includes(k as never)),
      ).toEqual([]);
    }
  });

  test("seeded with the design system's own page, words and agent color, every derived role lands on its value", () => {
    for (const scheme of ["light", "dark"] as const) {
      const tokens = TOKENS[scheme];
      const get = (role: string) => tokens.get(role) ?? "";
      for (const [role, { derive }] of Object.entries(DERIVED[scheme])) {
        // Picked by contrast on a moved ok, not a step from a seed: the design system's dark one is its own choice.
        if (role === "on-ok") continue;
        const page = get("bg");
        const own = tokens.get(role) ?? get("sunken");
        const expected = over(own.startsWith("var(") ? get(own.slice(6, -1)) : plain(own), page);
        const derived = over(derive(get as never), page);
        const off = Math.max(...[1, 3, 5].map((i) => Math.abs(channel(derived, i) - channel(expected, i))));
        expect({ role, scheme, close: off <= (role === "warn-soft" ? 12 : 4) }).toEqual({ role, scheme, close: true });
      }
    }
  });
});

describe("parseTheme", () => {
  test("a file of seeds and roles reads as a theme", () => {
    const parsed = parseTheme({
      version: 1,
      id: "my-blue",
      name: " My blue ",
      colors: { agent: "#2255cc" },
      light: { bg: "#FAFBFF", ink: "#123" },
      dark: { bg: " #0a0c14 ", line: "#ffffff24" },
    });
    expect(parsed).toEqual({
      ok: true,
      theme: {
        id: "my-blue",
        name: "My blue",
        colors: { agent: "#2255cc" },
        light: { bg: "#fafbff", ink: "#112233" },
        dark: { bg: "#0a0c14", line: "#ffffff24" },
      },
    });
  });

  test("every mistake at once, each naming its field; nothing that is not a color gets through", () => {
    const parsed = parseTheme({
      version: 2,
      id: "Default Theme",
      name: "",
      accent: "#fff",
      colors: { bg: "var(--ink)", backgound: "#fff", ink: "url(https://example.com/x.png)" },
      light: { agent: "#fff; } body { display: none" },
      dark: "dark",
    });
    expect(parsed.ok).toBe(false);
    expect(parsed.ok ? [] : parsed.errors).toEqual([
      "version: must be 1",
      "id: lower-case letters, digits and hyphens, starting with a letter or digit, at most 48",
      "name: between 1 and 48 characters",
      "accent: not a theme field",
      'colors.bg: not a hex color ("#rrggbb" or "#rrggbbaa")',
      "colors.backgound: not a role (docs/design/themes.md lists them)",
      'colors.ink: not a hex color ("#rrggbb" or "#rrggbbaa")',
      'light.agent: not a hex color ("#rrggbb" or "#rrggbbaa")',
      "dark: an object of roles and colors",
    ]);
  });

  test("a theme the app ships keeps its id", () => {
    const parsed = parseTheme({ version: 1, id: "ocean", name: "Mine" });
    expect(parsed.ok ? [] : parsed.errors).toEqual(['id: "ocean" is a theme the app ships; pick another']);
  });

  test("a theme of one mode names it, and has no colors for the other", () => {
    const dark = parseTheme({ version: 1, id: "night", name: "Night", appearance: "dark", dark: { bg: "#111" } });
    expect(dark.ok && dark.theme).toEqual({ id: "night", name: "Night", appearance: "dark", dark: { bg: "#111111" } });
    const wrong = parseTheme({ version: 1, id: "night", name: "Night", appearance: "dark", light: { bg: "#fff" } });
    expect(wrong.ok ? [] : wrong.errors).toEqual(['light: a dark theme has no light mode; put its colors in "dark"']);
    const unknown = parseTheme({ version: 1, id: "night", name: "Night", appearance: "dim" });
    expect(unknown.ok ? [] : unknown.errors).toEqual(['appearance: "light" or "dark"']);
  });
});

describe("themeScheme", () => {
  test("a theme of one mode shows it whatever the person chose; one of both follows their choice", () => {
    const dracula = BUILT_IN_THEMES.find((t) => t.id === "dracula");
    expect(dracula && themeScheme(dracula, "light")).toBe("dark");
    expect(themeScheme({ id: "ocean", name: "Ocean" }, "light")).toBe("light");
  });
});

describe("themeVars", () => {
  test("only what the theme moves: an agent color alone changes the agent family and nothing else", () => {
    const vars = themeVars({ id: "a", name: "A", colors: { agent: "#d02670" } }, "light");
    expect(Object.keys(vars).sort()).toEqual(["--agent", "--agent-soft", "--agent2", "--on-agent"]);
    expect(contrastRatio(vars["--agent"] ?? "", TOKENS.light.get("bg") ?? "")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(vars["--agent"] ?? "", vars["--on-agent"] ?? "")).toBeGreaterThanOrEqual(4.5);
  });

  test("the agent color reads on the theme's own page, not the design system's", () => {
    const dim = "#d8d2c4";
    const vars = themeVars({ id: "a", name: "A", light: { bg: dim, agent: "#c9a227" } }, "light");
    expect(contrastRatio(vars["--agent"] ?? "", dim)).toBeGreaterThanOrEqual(4.5);
  });

  test("a seed brings the roles derived from it; a role the theme names wins; the mode's own beats colors", () => {
    const theme: Theme = {
      id: "a",
      name: "A",
      colors: { bg: "#ffffff", muted: "#555555" },
      dark: { bg: "#000000" },
    };
    const light = themeVars(theme, "light");
    expect(light["--bg"]).toBe("#ffffff");
    expect(light["--muted"]).toBe("#555555");
    expect(light["--raised"]).toBe("#ffffff");
    expect(light["--muted"]).not.toBe(light["--faint"]);
    expect(light["--line"]).toBeUndefined();
    expect(themeVars(theme, "dark")["--bg"]).toBe("#000000");
  });

  test("the stylesheet outranks tokens.css's selectors and reaches a part drawn in the other mode", () => {
    const sheet = themeStylesheet({ id: "a", name: "A", light: { bg: "#ffffff" }, dark: { bg: "#000000" } });
    expect(sheet).toContain(':root:root:not([data-theme="dark"]),\n:root [data-theme="light"] {\n  --bg: #ffffff;');
    expect(sheet).toContain(':root:root[data-theme="dark"],\n:root [data-theme="dark"] {');
    expect(themeStylesheet({ id: "default", name: "Default" })).toBe("");
  });
});

describe("the themes the app ships", () => {
  for (const theme of BUILT_IN_THEMES)
    test(`${theme.id}: every color is plain, and its words and code read on its pages in both modes`, () => {
      for (const scheme of ["light", "dark"] as const) {
        const vars = themeVars(theme, scheme);
        expect(Object.values(vars).filter((v) => !isHex(v))).toEqual([]);
        const color = (role: string) => vars[`--${role}`] ?? plain(TOKENS[scheme].get(role) ?? "");
        for (const page of ["bg", "raised", "pane", "side"])
          for (const [words, floor] of [
            ["ink", 7],
            ["ink2", 7],
            ["muted", 4.5],
            ["faint", 4.5],
            ["agent", 4.5],
            ["code-keyword", 4.5],
            ["code-string", 4.5],
            ["code-number", 4.5],
            ["code-function", 4.5],
          ] as const)
            expect({ scheme, page, words, readable: contrastRatio(color(words), color(page)) >= floor }).toEqual({
              scheme,
              page,
              words,
              readable: true,
            });
      }
    });
});
