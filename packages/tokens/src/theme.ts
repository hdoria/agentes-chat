/**
 * Themes: a named set of colors laid over the design system's tokens (`packages/ui/src/styles/tokens.css`), for the
 * light and the dark mode. A theme names only what it changes. What it leaves out keeps the design system's value, or,
 * when the theme moved a color it is derived from (a seed: the page, the words, the agent color, the amber), follows
 * that seed (`DERIVED`), worked out here to a plain color so the phone, which has no color-mix(), can paint it too.
 * The guide for writing one is `docs/design/themes.md`.
 *
 * Order, last wins: the design system, then the theme's `colors` (both modes), then its `light` or `dark`. A
 * workspace's accent (ADR 0193) still paints the agent family over all of them.
 */
import { accentTokensOn, contrastRatio, readableOn } from "./accent";
import { alpha, isHex, mix } from "./color";
import { dark, light } from "./generated";
import { RESERVED_THEME_IDS } from "./themes";

export type ThemeScheme = "light" | "dark";

/** Every color a theme may set: tokens.css's custom properties of the light and dark blocks, by their CSS name. */
export const THEME_ROLES = [
  "bg",
  "raised",
  "raised-2",
  "sunken",
  "side",
  "pane",
  "side-hover",
  "side-chosen",
  "glass",
  "glass-solid",
  "line",
  "line2",
  "line-strong",
  "ink",
  "ink2",
  "muted",
  "faint",
  "agent",
  "agent2",
  "agent-soft",
  "on-agent",
  "ok",
  "warn",
  "warn-soft",
  "on-warn",
  "on-ok",
  "danger",
  "info",
  "plate",
  "plate-soft",
  "shade",
  "shine",
  "neutral",
  "scrim",
  "chosen-bg",
  "code-keyword",
  "code-string",
  "code-number",
  "code-function",
  "term-selection",
  "ansi-black",
  "ansi-red",
  "ansi-green",
  "ansi-yellow",
  "ansi-blue",
  "ansi-magenta",
  "ansi-cyan",
  "ansi-white",
  "ansi-bright-black",
  "ansi-bright-red",
  "ansi-bright-green",
  "ansi-bright-yellow",
  "ansi-bright-blue",
  "ansi-bright-magenta",
  "ansi-bright-cyan",
  "ansi-bright-white",
] as const;
export type ThemeRole = (typeof THEME_ROLES)[number];
export type ThemeColors = Partial<Record<ThemeRole, string>>;

export interface Theme {
  /** Stable, lower-case: `^[a-z0-9][a-z0-9-]{0,47}$`. */
  id: string;
  name: string;
  /**
   * The one mode a theme draws, when it draws one only (a dark theme, like Dracula): while it is picked the app shows
   * that mode, whatever light or dark the person chose. Left out, the theme draws both and follows their choice.
   */
  appearance?: ThemeScheme;
  /** Both modes. */
  colors?: ThemeColors;
  light?: ThemeColors;
  dark?: ThemeColors;
}

/** The mode the app shows with a theme picked: the theme's own when it has one only, else the person's choice. */
export const themeScheme = (theme: Theme, chosen: ThemeScheme): ThemeScheme => theme.appearance ?? chosen;

/** A role's color in one mode: the theme's, else derived, else the design system's. */
type Get = (role: ThemeRole) => string;
type Derivation = { from: readonly ThemeRole[]; derive: (get: Get) => string };

/** The pages words sit on: a derived gray keeps 4.5:1 on each (`readable`). */
const PAGES: readonly ThemeRole[] = ["bg", "raised", "pane", "side"];
const AA = 4.5;
/** The ink's second step reads as the ink does: 7:1 (AAA). */
const AAA = 7;

const toward = (base: ThemeRole, other: ThemeRole | "white" | "black", share: number) => (get: Get) =>
  mix(get(base), other === "white" ? "#ffffff" : other === "black" ? "#000000" : get(other), share);

/** Words between the page and the ink: `share` of the ink, more if that is what `floor` on every page takes. */
const readable =
  (share: number, floor = AA) =>
  (get: Get) => {
    for (let s = share; s < 100; s++) {
      const color = mix(get("bg"), get("ink"), s);
      if (PAGES.every((page) => contrastRatio(color, get(page)) >= floor)) return color;
    }
    return get("ink");
  };

/** A syntax color the theme leaves out: the design system's, moved in lightness until it reads on the theme's pages. */
const code = (role: ThemeRole, scheme: ThemeScheme): Derivation => ({
  from: PAGES,
  derive: (get) => readableOn(SYSTEM[scheme][camel(role)] ?? "", scheme, PAGES.map(get)),
});
/** The words on the ok green when a theme moves it: white, the page or the ink, whichever reads best on it. */
const onOk: Derivation = {
  from: ["ok"],
  derive: (get) =>
    ["#ffffff", get("bg"), get("ink")].reduce((best, c) =>
      contrastRatio(c, get("ok")) > contrastRatio(best, get("ok")) ? c : best,
    ),
};
const CODE_ROLES = ["code-keyword", "code-string", "code-number", "code-function"] as const;
const codeOf = (scheme: ThemeScheme) => Object.fromEntries(CODE_ROLES.map((role) => [role, code(role, scheme)]));

/**
 * How a role follows its seeds when a theme moves a seed and leaves the role out. The shares give back the design
 * system's own steps from its own seeds (within 4 per channel; the amber's quiet surface within 12, a hand-picked
 * tint), so a theme that sets only `bg` and `ink` keeps the design system's rhythm of surfaces, lines and grays.
 */
export const DERIVED: Record<ThemeScheme, Partial<Record<ThemeRole, Derivation>>> = {
  light: {
    raised: { from: ["bg"], derive: toward("bg", "white", 70) },
    "raised-2": { from: ["bg"], derive: (get) => get("raised") },
    sunken: { from: ["bg", "ink"], derive: toward("bg", "ink", 3) },
    side: { from: ["bg"], derive: toward("bg", "agent", 2) },
    pane: { from: ["bg"], derive: (get) => get("raised") },
    glass: { from: ["bg"], derive: (get) => alpha(get("raised"), 88) },
    "glass-solid": { from: ["bg"], derive: (get) => get("bg") },
    line: { from: ["ink"], derive: (get) => alpha(get("ink"), 7) },
    line2: { from: ["ink"], derive: (get) => alpha(get("ink"), 12) },
    "line-strong": { from: ["bg", "ink"], derive: toward("bg", "ink", 49) },
    ink2: { from: ["bg", "ink"], derive: readable(89, AAA) },
    muted: { from: ["bg", "ink"], derive: readable(65) },
    faint: { from: ["bg", "ink"], derive: readable(57) },
    "warn-soft": { from: ["warn"], derive: toward("bg", "warn", 12) },
    "on-ok": onOk,
    ...codeOf("light"),
  },
  dark: {
    raised: { from: ["bg", "ink"], derive: toward("bg", "ink", 7) },
    "raised-2": { from: ["bg", "ink"], derive: toward("bg", "ink", 12) },
    sunken: { from: ["bg"], derive: toward("bg", "black", 14) },
    side: { from: ["bg"], derive: (get) => mix(mix(get("bg"), "#000000", 25), get("agent"), 6) },
    pane: { from: ["bg", "ink"], derive: toward("bg", "ink", 5) },
    glass: { from: ["bg", "ink"], derive: (get) => alpha(get("raised"), 86) },
    "glass-solid": { from: ["bg", "ink"], derive: toward("bg", "ink", 8) },
    line: { from: ["ink"], derive: (get) => alpha(get("ink"), 14) },
    line2: { from: ["ink"], derive: (get) => alpha(get("ink"), 22) },
    "line-strong": { from: ["bg", "ink"], derive: toward("bg", "ink", 51) },
    ink2: { from: ["bg", "ink"], derive: readable(90, AAA) },
    muted: { from: ["bg", "ink"], derive: readable(72) },
    faint: { from: ["bg", "ink"], derive: readable(65) },
    "warn-soft": { from: ["warn"], derive: toward("bg", "warn", 15) },
    "chosen-bg": { from: ["bg", "ink"], derive: toward("bg", "ink", 14) },
    "on-ok": onOk,
    ...codeOf("dark"),
  },
};

const camel = (role: string) => role.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());
const SYSTEM = { light, dark } as unknown as Record<ThemeScheme, Record<string, string>>;

/** The roles of one mode as the theme sets them: `colors`, then the mode's own. */
export const ownColors = (theme: Theme, scheme: ThemeScheme): ThemeColors => ({
  ...theme.colors,
  ...theme[scheme],
});

/** One mode of a theme: each role's color (the theme's, derived, or the design system's) and the roles it changes. */
function resolve(theme: Theme, scheme: ThemeScheme) {
  const own = ownColors(theme, scheme);
  const moved = (role: ThemeRole) => role in own;
  const family = own.agent ? accentTokensOn(own.agent, scheme, own.bg ?? "") : undefined;
  const fromFamily: ThemeColors = family
    ? { agent: family.agent, agent2: family.agent2, "agent-soft": family.agentSoft, "on-agent": family.onAgent }
    : {};
  const seen = new Map<ThemeRole, string>();
  const get: Get = (role) => {
    const known = seen.get(role);
    if (known) return known;
    const derivation = DERIVED[scheme][role];
    const value =
      (role === "agent" ? fromFamily.agent : own[role]) ??
      (moved(role) ? undefined : fromFamily[role]) ??
      (derivation?.from.some(moved) ? derivation.derive(get) : undefined) ??
      SYSTEM[scheme][camel(role)] ??
      "";
    if (!isHex(value)) throw new Error(`theme ${theme.id}: ${role} has no plain color to derive from (${value})`);
    seen.set(role, value);
    return value;
  };
  const changed = THEME_ROLES.filter(
    (role) => moved(role) || role in fromFamily || DERIVED[scheme][role]?.from.some(moved),
  );
  return { get, changed };
}

/**
 * Every role the theme changes in one mode, by custom property, each a plain color. A seed brings what is derived from
 * it; a role the theme names wins over its derivation. The agent family follows the agent color as a workspace's
 * accent does (`accentTokensOn`: 4.5:1 on the theme's page and with its on-color).
 */
export function themeVars(theme: Theme, scheme: ThemeScheme): Record<string, string> {
  const { get, changed } = resolve(theme, scheme);
  return Object.fromEntries(changed.map((role) => [`--${role}`, get(role)]));
}

/** The colors a picture of the theme shows in one mode (a window: its sidebar, page, card, words, line and agent). */
export function themeSwatch(theme: Theme, scheme: ThemeScheme) {
  const { get } = resolve(theme, scheme);
  return {
    side: get("side"),
    bg: get("bg"),
    raised: get("raised"),
    ink: get("ink"),
    muted: get("muted"),
    agent: get("agent"),
  };
}

/**
 * The theme as one stylesheet, both modes. Its selectors outrank tokens.css's (`:root` and `[data-theme]`) whatever
 * the order the sheets load in, and reach a part drawn in the other mode (`data-theme="dark"` on a dark bar).
 */
export function themeStylesheet(theme: Theme): string {
  const block = (selectors: string, vars: Record<string, string>) => {
    const lines = Object.entries(vars).map(([name, value]) => `  ${name}: ${value};`);
    return lines.length ? `${selectors} {\n${lines.join("\n")}\n}` : "";
  };
  return [
    block(':root:root:not([data-theme="dark"]),\n:root [data-theme="light"]', themeVars(theme, "light")),
    block(':root:root[data-theme="dark"],\n:root [data-theme="dark"]', themeVars(theme, "dark")),
  ]
    .filter(Boolean)
    .join("\n");
}

const ROLE_SET = new Set<string>(THEME_ROLES);
const ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const SHORT_HEX = /^#([0-9a-f])([0-9a-f])([0-9a-f])([0-9a-f])?$/;

/** "#rgb", "#rgba", "#rrggbb" or "#rrggbbaa" as lower-case "#rrggbb" or "#rrggbbaa"; anything else, undefined. */
export function themeColor(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const v = value.trim().toLowerCase();
  const short = SHORT_HEX.exec(v);
  const long = short
    ? `#${short
        .slice(1)
        .map((c) => (c ?? "").repeat(2))
        .join("")}`
    : v;
  return isHex(long) ? long : undefined;
}

export type ThemeParse = { ok: true; theme: Theme } | { ok: false; errors: string[] };

/**
 * A theme from a file or a paste (`{ "version": 1, "id", "name", "appearance"?, "colors"?, "light"?, "dark"? }`): every
 * error at once,
 * each naming its field, so the person fixes the file in one go. Unknown roles are errors, not skipped: a typo would
 * otherwise change nothing in silence. Colors are hex only, so a theme from anywhere is only colors.
 */
export function parseTheme(input: unknown): ThemeParse {
  const errors: string[] = [];
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return { ok: false, errors: ["a theme is a JSON object"] };
  const raw = input as Record<string, unknown>;
  if (raw.version !== 1) errors.push("version: must be 1");
  if (typeof raw.id !== "string" || !ID.test(raw.id))
    errors.push("id: lower-case letters, digits and hyphens, starting with a letter or digit, at most 48");
  else if (RESERVED_THEME_IDS.has(raw.id)) errors.push(`id: "${raw.id}" is a theme the app ships; pick another`);
  if (typeof raw.name !== "string" || !raw.name.trim() || raw.name.length > 48)
    errors.push("name: between 1 and 48 characters");
  for (const key of Object.keys(raw))
    if (!["version", "id", "name", "appearance", "colors", "light", "dark"].includes(key))
      errors.push(`${key}: not a theme field`);
  const theme: Theme = { id: String(raw.id ?? ""), name: String(raw.name ?? "").trim() };
  if (raw.appearance !== undefined) {
    if (raw.appearance !== "light" && raw.appearance !== "dark") errors.push('appearance: "light" or "dark"');
    else {
      theme.appearance = raw.appearance;
      const other = raw.appearance === "dark" ? "light" : "dark";
      if (raw[other] !== undefined)
        errors.push(`${other}: a ${raw.appearance} theme has no ${other} mode; put its colors in "${raw.appearance}"`);
    }
  }
  for (const group of ["colors", "light", "dark"] as const) {
    const value = raw[group];
    if (value === undefined) continue;
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      errors.push(`${group}: an object of roles and colors`);
      continue;
    }
    const colors: ThemeColors = {};
    for (const [role, color] of Object.entries(value)) {
      const hex = themeColor(color);
      if (!ROLE_SET.has(role)) errors.push(`${group}.${role}: not a role (docs/design/themes.md lists them)`);
      else if (!hex) errors.push(`${group}.${role}: not a hex color ("#rrggbb" or "#rrggbbaa")`);
      else colors[role as ThemeRole] = hex;
    }
    theme[group] = colors;
  }
  return errors.length ? { ok: false, errors } : { ok: true, theme };
}

/** The theme as the file `parseTheme` reads. */
export const themeFile = (theme: Theme) => JSON.stringify({ version: 1, ...theme }, null, 2);
