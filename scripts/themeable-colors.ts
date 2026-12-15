/**
 * Turns the literal colors of the app's stylesheets into the tokens a theme sets (docs/design/themes.md), by rules:
 *
 *   bun scripts/themeable-colors.ts           what it would change, by file
 *   bun scripts/themeable-colors.ts --write   changes the files
 *
 * Running it twice changes nothing the second time, so it runs again after any change to
 * the stylesheets and gives the same result. Each declaration is read with the mode its rule applies in (light, dark or
 * both, from `[data-theme]` in its selector):
 *
 * - a solid color equal to a token of that mode becomes the token (`#151514` in a light rule is `var(--ink)`);
 * - black, white and the gray of a plate, solid or see-through, become `--shade`, `--shine`, `--neutral` or a mix of
 *   them (`rgba(0, 0, 0, 0.08)` is `color-mix(in srgb, var(--shade) 8%, transparent)`); `--shade` is the design
 *   system's warm black in light (its shadows' `rgba(23, 23, 22, …)`) and black in dark. A solid warm black that is no
 *   token of its mode (a dark key's ink) is left to judge;
 * - in a mode's own rule, the ink's color see-through is the ink (`rgba(23, 23, 22, 0.05)` in light, white in dark):
 *   a theme's ink then tints it, as the design system's lines are its ink.
 *
 * `FIXES` lists, by file, what a rule can't decide (a light card drawn the same in both modes). Pictures of something
 * else keep their colors (`DRAWINGS`). What is left shows in the UI counter `color-raw`.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DRAWINGS, FIXED } from "./fixed-colors";
import { workingTree } from "./ui-counters";

const ROOT = join(import.meta.dir, "..");
const TOKENS_CSS = "packages/ui/src/styles/tokens.css";

/** What a rule can't decide, by file: [the declaration's text as it is, what it becomes]. */
export const FIXES: Record<string, [string, string][]> = {
  "packages/ui/src/styles/components.css": [
    // A field is a card on the page; a card's well sits between the page's well and the card.
    ["--field-bg: #ffffff;", "--field-bg: var(--raised);"],
    ["--card-well: #f6f6f3;", "--card-well: color-mix(in srgb, var(--sunken) 75%, var(--raised));"],
    ["--card-well: #121211;", "--card-well: color-mix(in srgb, var(--bg) 77%, var(--raised));"],
    // A person's plate without a photo: the card, a step toward the ink.
    ["--person-a: #e9e9e5;", "--person-a: color-mix(in srgb, var(--ink) 10%, var(--raised));"],
    ["--person-b: #d9d9d4;", "--person-b: color-mix(in srgb, var(--ink) 17%, var(--raised));"],
    ["--person-a: #3a3a37;", "--person-a: color-mix(in srgb, var(--ink) 14%, var(--raised));"],
    ["--person-b: #2a2a28;", "--person-b: color-mix(in srgb, var(--ink) 7%, var(--raised));"],
    ["--b1-face-hover: linear-gradient(180deg, #fff 0%,", "--b1-face-hover: linear-gradient(180deg, var(--shine) 0%,"],
    // The composer's keys are the ink's color, their letters the page's: dark keys in light, light keys in dark.
    [
      "--composer-key: linear-gradient(180deg, #2c2c29 0%, #1a1a18 100%);",
      "--composer-key: linear-gradient(180deg, color-mix(in srgb, var(--ink) 90%, var(--shine)) 0%, color-mix(in srgb, var(--ink) 98%, var(--shine)) 100%);",
    ],
    ["--composer-key-ink: #fbfbfa;", "--composer-key-ink: var(--bg);"],
    [
      "--composer-key: linear-gradient(180deg, #fbfbf9 0%, #e4e4e0 100%);",
      "--composer-key: linear-gradient(180deg, color-mix(in srgb, var(--ink) 25%, var(--shine)) 0%, color-mix(in srgb, var(--ink) 95%, var(--shade)) 100%);",
    ],
    ["--composer-key-ink: #151514;", "--composer-key-ink: var(--bg);"],
  ],
  // A slider's knob: white, a touch darker at its foot.
  "apps/web/src/components/chat-wallpaper.css": [
    [
      "background: linear-gradient(180deg, #fff, #f1f1ee);",
      "background: linear-gradient(180deg, var(--shine), color-mix(in srgb, var(--shine) 94%, var(--shade)));",
    ],
    ["background: #fff;", "background: var(--shine);"],
  ],
  "apps/web/src/components/blocks/spec-block.css": [
    [
      "background: linear-gradient(180deg, #fff, #f1f1ee);",
      "background: linear-gradient(180deg, var(--shine), color-mix(in srgb, var(--shine) 94%, var(--shade)));",
    ],
    ["background: #fff;", "background: var(--shine);"],
  ],
  // The canvas's selection handles.
  "apps/web/src/components/live/canvas/canvas.css": [
    ["background: #fff;", "background: var(--shine);"],
    ["background: #fff;", "background: var(--shine);"],
    ["background: #fff;", "background: var(--shine);"],
  ],
  // An editor's current line and selection, as the terminal's.
  "apps/web/src/components/code/code.css": [
    [
      "--code-editor-line: rgba(127, 127, 120, 0.08);",
      "--code-editor-line: color-mix(in srgb, var(--neutral) 8%, transparent);",
    ],
    ["--code-editor-sel: rgba(90, 140, 240, 0.24);", "--code-editor-sel: var(--term-selection);"],
  ],
  // A loading page's placeholder lines: the ink, see-through.
  "apps/web/src/components/browser/browser.css": [
    ["background: rgba(20, 22, 30, 0.07);", "background: color-mix(in srgb, var(--ink) 7%, transparent);"],
  ],
  // Words on a state's color take that state's on-color.
  "apps/web/src/components/arrival/arrival.css": [
    ["background: var(--attention);\n  color: #fff;", "background: var(--attention);\n  color: var(--on-warn);"],
  ],
  "apps/web/src/components/arrival/welcome-wizard.css": [
    [
      "background: var(--ok);\n  box-shadow: none;\n  color: #fff;",
      "background: var(--ok);\n  box-shadow: none;\n  color: var(--on-ok);",
    ],
  ],
  "apps/web/src/pages/onboarding/celebrate-step.css": [
    [
      "background: var(--ok);\n  box-shadow: none;\n  color: var(--on-dark);",
      "background: var(--ok);\n  box-shadow: none;\n  color: var(--on-ok);",
    ],
  ],
  // The welcome's wall: a panel tinted with the agent color, as the theme has it.
  "apps/web/src/pages/onboarding/shell.css": [
    ["color-mix(in srgb, #3f88f5 16%, transparent)", "color-mix(in srgb, var(--agent) 16%, transparent)"],
    [
      "color-mix(in srgb, #3f88f5 7%, var(--surface-raised))",
      "color-mix(in srgb, var(--agent) 7%, var(--surface-raised))",
    ],
    [
      "color-mix(in srgb, #3f88f5 9%, var(--surface-raised))",
      "color-mix(in srgb, var(--agent) 9%, var(--surface-raised))",
    ],
  ],
  // Fallbacks for properties no sheet sets: online and done are the state's green.
  "apps/web/src/components/people-usage.css": [["var(--online, #2f8f4e)", "var(--ok)"]],
  "apps/web/src/components/new-agent/new-agent-card.css": [
    ["var(--ok, #1f8a4c)", "var(--ok)"],
    ["background: var(--ok);\n  color: var(--on-dark);", "background: var(--ok);\n  color: var(--on-ok);"],
  ],
};

/** Declarations whose colors are arithmetic, not looks: a color picker's pure black, white and hues. */
const KEEP = [/var\(--hue\)/, /#f00\b/];
/** Tokens a solid color is never matched to by value: the agent's color means an agent (design-source.test.ts). */
const NOT_BY_VALUE = /^(?:agent|agent2|agent-soft|on-agent|shade|shine|neutral)$/;

type Mode = "light" | "dark" | "both";

/** The mode a rule applies in, from its selector and the at-rules around it. */
export function modeOf(selector: string, atRules: string[]): Mode {
  const all = [selector, ...atRules].join(" ");
  if (/data-theme=["']?dark|prefers-color-scheme:\s*dark/.test(all)) return "dark";
  if (/data-theme=["']?light|prefers-color-scheme:\s*light/.test(all)) return "light";
  return "both";
}

type Rgba = [number, number, number, number];

/** A literal color as red, green, blue (0 to 255) and alpha, or null when it isn't one these rules read. */
export function readColor(text: string): Rgba | null {
  const t = text.trim().toLowerCase();
  if (t === "white") return [255, 255, 255, 1];
  if (t === "black") return [0, 0, 0, 1];
  const hex = /^#([0-9a-f]{3,8})$/.exec(t)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join("") : hex;
    if (full.length !== 6 && full.length !== 8) return null;
    const n = (i: number) => Number.parseInt(full.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), full.length === 8 ? n(6) / 255 : 1];
  }
  const fn = /^rgba?\(([^)]*)\)$/.exec(t)?.[1];
  if (!fn) return null;
  const parts = fn
    .replace(/\//g, " ")
    .split(/[\s,]+/)
    .filter(Boolean);
  if (parts.length < 3) return null;
  const [r, g, b] = parts.slice(0, 3).map(Number) as [number, number, number];
  const a = parts[3] === undefined ? 1 : parts[3].endsWith("%") ? Number.parseFloat(parts[3]) / 100 : Number(parts[3]);
  return [r, g, b, a].some(Number.isNaN) ? null : [r, g, b, a];
}

const percent = (a: number) => `${Math.round(a * 1000) / 10}%`;
const see = (token: string, a: number) =>
  a >= 1 ? `var(--${token})` : `color-mix(in srgb, var(--${token}) ${percent(a)}, transparent)`;
const near = ([r, g, b]: Rgba, [x, y, z]: readonly number[]) =>
  Math.max(Math.abs(r - (x ?? 0)), Math.abs(g - (y ?? 0)), Math.abs(b - (z ?? 0))) <= 2;
const SHADOW_PROPERTY = /^(?:box-shadow|text-shadow|filter|--[\w-]*shadow[\w-]*)$/;

/** The solid colors of each mode's tokens, by value: "#151514" → "ink" in light. */
function tokenValues(css: string): Record<"light" | "dark", Map<string, string>> {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const block = (selector: string) =>
    [...clean.matchAll(/([^{}]+)\{([^}]*)\}/g)].find((m) => (m[1] ?? "").includes(selector))?.[2] ?? "";
  const solids = (body: string) => {
    const out = new Map<string, string>();
    for (const m of body.matchAll(/--([\w-]+)\s*:\s*(#[0-9a-f]{6})\s*;/gi)) {
      const value = (m[2] ?? "").toLowerCase();
      if (!out.has(value)) out.set(value, m[1] ?? "");
    }
    return out;
  };
  return { light: solids(block('[data-theme="light"]')), dark: solids(block('[data-theme="dark"]')) };
}

/** The token expression for one literal color in one declaration, or null to leave it. */
export function themeable(
  literal: string,
  ctx: { mode: Mode; property: string; inMix: boolean; tokens: Record<"light" | "dark", Map<string, string>> },
): string | null {
  const color = readColor(literal);
  if (!color) return null;
  const [r, g, b, a] = color;
  const hex = `#${[r, g, b].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
  const shadow = SHADOW_PROPERTY.test(ctx.property);
  if (a >= 1 && ctx.mode !== "both" && !ctx.inMix && hex !== "#ffffff" && hex !== "#000000") {
    const token = ctx.tokens[ctx.mode].get(hex);
    if (token && !NOT_BY_VALUE.test(token)) return `var(--${token})`;
  }
  const black = near(color, [0, 0, 0]);
  const warmBlack = near(color, [23, 23, 22]) || near(color, [21, 21, 20]);
  // A see-through near-black in a shadow (a cool `rgba(9, 20, 34, 0.05)`) is a shadow all the same.
  const shadowBlack = shadow && a < 1 && Math.max(r, g, b) <= 40;
  const white = near(color, [255, 255, 255]);
  const gray = near(color, [127, 127, 127]);
  if (!shadow && !ctx.inMix && a < 1) {
    if (ctx.mode === "light" && warmBlack) return see("ink", a);
    if (ctx.mode === "dark" && white) return see("ink", a);
  }
  if (a >= 1 && !ctx.inMix && (black || white) && !shadow) {
    if (
      white &&
      /^(?:color|fill|stroke|caret-color|outline-color|border(?:-\w+)*-color|border(?:-\w+)?)$/.test(ctx.property)
    )
      return "var(--on-dark)";
    if (black && /^(?:background(?:-color)?|--[\w-]*bg)$/.test(ctx.property)) return "var(--media-bg)";
    return null;
  }
  if (a >= 1 && warmBlack && !shadow) return null;
  if (black || warmBlack || shadowBlack) return see("shade", a);
  if (white) return see("shine", a);
  if (gray) return see("neutral", a);
  return null;
}

const LITERAL = /#[0-9a-f]{3,8}\b|\brgba?\([^()]*\)|(?<![\w-])(?:white|black)(?![\w-])/gi;
const MASK = /^\s*(?:-webkit-)?mask(?:-image)?\s*:/;

/** Whether the text ends inside a color-mix()'s parentheses, however deep its var()s nest. */
function insideMix(before: string): boolean {
  let depth = 0;
  for (let i = before.length - 1; i >= 0; i--) {
    if (before[i] === ")") depth++;
    else if (before[i] === "(") {
      if (depth === 0) return before.slice(0, i).endsWith("color-mix");
      depth--;
    }
  }
  return false;
}

/** One sheet with its literal colors made tokens where a rule (or a fix) decides; the same sheet again is unchanged. */
export function rewrite(file: string, source: string, tokens: Record<"light" | "dark", Map<string, string>>) {
  let out = "";
  let changed = 0;
  // The decisions first, so a rule never reaches what a fix names.
  let css = source;
  for (const [from, to] of FIXES[file] ?? []) {
    if (css.includes(from)) {
      css = css.replace(from, to);
      changed++;
    }
  }
  const stack: { selector: string; at: boolean }[] = [];
  let i = 0;
  let start = 0;
  const flush = (end: number) => {
    const text = css.slice(start, end);
    const colon = text.indexOf(":");
    const property = colon > 0 ? text.slice(0, colon).trim().toLowerCase() : "";
    const inRule = stack.length > 0 && !stack[stack.length - 1]?.at;
    // With its terminator: a fixed line's text ends in ";".
    const whole = css.slice(start, end + 1);
    const fixed = FIXED.some((f) => f.file === file && whole.includes(f.text));
    if (!inRule || colon < 0 || fixed || MASK.test(text) || KEEP.some((k) => k.test(text))) {
      out += text;
      return;
    }
    const selector = stack
      .filter((s) => !s.at)
      .map((s) => s.selector)
      .join(" ");
    const atRules = stack.filter((s) => s.at).map((s) => s.selector);
    const mode = modeOf(selector, atRules);
    const value = text.slice(colon + 1);
    const comments = [...value.matchAll(/\/\*[\s\S]*?\*\//g)].map((m) => [m.index, m.index + m[0].length] as const);
    const next = value.replace(LITERAL, (literal, at: number) => {
      if (comments.some(([from, to]) => at >= from && at < to)) return literal;
      const before = value.slice(0, at);
      const inMix = insideMix(before);
      const made = themeable(literal, { mode, property, inMix, tokens });
      if (made) changed++;
      return made ?? literal;
    });
    out += text.slice(0, colon + 1) + next;
  };
  while (i < css.length) {
    const ch = css[i];
    if (ch === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      i = end < 0 ? css.length : end + 2;
      continue;
    }
    if (ch === "{") {
      const head = css.slice(start, i);
      out += head + ch;
      stack.push({ selector: head.trim(), at: head.trim().startsWith("@") });
      start = i + 1;
    } else if (ch === "}" || ch === ";") {
      flush(i);
      out += ch;
      if (ch === "}") stack.pop();
      start = i + 1;
    }
    i++;
  }
  out += css.slice(start);
  return { css: out, changed };
}

if (import.meta.main) {
  const write = process.argv.includes("--write");
  const tokens = tokenValues(readFileSync(join(ROOT, TOKENS_CSS), "utf8"));
  let total = 0;
  const written: string[] = [];
  for (const [file, css] of workingTree(ROOT)) {
    if (!file.endsWith(".css") || file === TOKENS_CSS || DRAWINGS.includes(file)) continue;
    const { css: next, changed } = rewrite(file, css, tokens);
    if (!changed || next === css) continue;
    total += changed;
    console.log(`${changed}\t${file}`);
    if (write) writeFileSync(join(ROOT, file), next);
    written.push(file);
  }
  // A token is longer than the literal it replaces: the formatter rewraps those lines as the repo's own sheets are.
  if (write && written.length) Bun.spawnSync(["bunx", "biome", "format", "--write", ...written], { cwd: ROOT });
  console.log(`${total} colors ${write ? "made tokens" : "would become tokens"}`);
}
