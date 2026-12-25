/**
 * The literal colors that stay literal on purpose, so the UI counter `color-raw` counts only what a theme should
 * reach and can't yet (docs/design/themes.md). Two kinds:
 *
 * - `DRAWINGS`: whole files that draw a picture of something else (a Mac's desktop, the welcome's art, the boot sky)
 *   or sit on one;
 * - `FIXED`: lines of a file, matched by their text, with why the color means itself and not the theme's, and how
 *   many lines of the file have that text (`times`): a new line with the same text still counts.
 *
 * A line here is a decision, not a debt: add one only with its reason. `fixed-colors.test.ts` checks that each entry
 * still matches exactly its `times`.
 */

export const DRAWINGS = [
  "apps/web/src/components/install/install.css",
  "apps/web/src/components/arrival/welcome-art.css",
  "apps/desktop/src/cover/cover.css",
  "apps/desktop/src/cover/private.css",
  "apps/desktop/src/layer/first-run/first-run.css",
  "apps/web/src/components/lodi-cursor/lodi-cursor.css",
  "apps/web/src/components/browser/agent-cursor.css",
  // "Send a report": a light card over the cover's sky, before the app and its theme load.
  "apps/desktop/src/report/report.css",
  // Brands: services' and countries' own colors.
  "packages/ui/src/brand/flags.ts",
  "packages/ui/src/brand/marks.ts",
  "apps/web/src/components/SocialButtons.tsx",
  "apps/web/src/components/wiki/ObsidianMark.tsx",
  // The agents' sky and its pixel art (ADR 0193 paints it only with a workspace's accent).
  "packages/ui/src/sky/math.ts",
  "packages/ui/src/sky/workspace.ts",
  "packages/ui/src/sky/team.ts",
  "packages/ui/src/sky/wallpaper.ts",
  "packages/ui/src/sky/chart.ts",
  "packages/ui/src/sky/burst.ts",
  "packages/ui/src/sky/avatar.ts",
  "packages/ui/src/components/RunPixels.tsx",
  "packages/ui/src/components/ToolPixels.tsx",
  "packages/ui/src/components/SearchPixels.tsx",
  "packages/ui/src/components/AutonomyPixels.tsx",
  "packages/ui/src/components/PixelSpinner.tsx",
  "packages/ui/src/components/JourneyScene.tsx",
  "apps/web/src/components/install/scenes.tsx",
  "apps/web/src/components/code/agent-voxel.ts",
  "apps/web/src/pages/onboarding/team-photo.ts",
  "apps/web/src/lib/agent-app-icon.ts",
  "apps/desktop/src/layer/first-run/marks.tsx",
  // A QR code: dark on white, or a camera can't read it.
  "packages/ui/src/components/QrCode.tsx",
  // Colors a person picks for what they make (text, highlights, shapes, slides): the same for everyone who opens it.
  "apps/web/src/components/live/type/TypeMenus.tsx",
  "apps/web/src/components/live/slides/pickers.tsx",
  "apps/web/src/components/live/canvas/palette.ts",
  "apps/web/src/components/live/canvas/tools.ts",
];

export type Fixed = { file: string; text: string; why: string; times: number };

const lines = (file: string, why: string, texts: (string | [string, number])[]): Fixed[] =>
  texts.map((t) => (typeof t === "string" ? { file, text: t, why, times: 1 } : { file, text: t[0], why, times: t[1] }));

const MASK = "a mask's black: how much shows, not a color";
const PAPER = "a page of a document: paper is white in every theme";
const SKY = "the agents' sky, fixed like the pixel agents (ADR 0193 paints it only with a workspace's accent)";
const LOGO = "the plate behind a logo, picked by the logo's own ink";
const BRAND = "a service's brand color";
const QR = "a QR code: dark on white, or a camera can't read it";
const PICKER = "a color picker's arithmetic: pure black, white and hues";

export const FIXED: Fixed[] = [
  ...lines("packages/ui/src/styles/components.css", MASK, [
    "--scroll-strip: linear-gradient(to left, #000 8px, transparent 0);",
    "--scroll-strip-x: linear-gradient(to top, #000 8px, transparent 0);",
    "#000 var(--ac-fade-start),",
    "#000 calc(100% - var(--ac-fade-end)),",
    // A row of tabs or filters, and the composer's row of files on a narrow touch screen.
    ["#000 var(--ac-row-fade-start, 0px),", 2],
    ["#000 calc(100% - var(--ac-row-fade-end, 0px)),", 2],
  ]),
  ...lines("apps/web/src/pages/issues.css", MASK, [
    "black var(--issue-fade-start, 0px),",
    "black calc(100% - var(--issue-fade-end, 0px)),",
  ]),
  ...lines("packages/ui/src/styles/components.css", PICKER, [
    "background: linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, var(--hue));",
    "background: linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00);",
  ]),
  ...lines("apps/web/src/layout.css", "a swatch for any color: the hue wheel itself", [
    "background: conic-gradient(from 200deg,",
  ]),
  ...lines("packages/ui/src/styles/components.css", "an engine's brand color (Claude Code, Codex)", [
    "stroke: #c0603a;",
    "stroke: #1d7a82;",
    "stroke: #e8916b;",
    "stroke: #5cc3bd;",
  ]),
  ...lines("packages/ui/src/styles/components.css", SKY, [
    "stroke: #0063d1;",
    "fill: #0063d1;",
    "stroke: #5aa8ff;",
    "fill: #5aa8ff;",
    "--agent-eye: #ffffff;",
    "background: #0b1330;",
    "background: #2468dc;",
    "background: #fff;",
    "fill: #cfe6ff;",
    "fill: #cfe0f7;",
    "fill: #8fb2e2;",
  ]),
  ...lines("packages/ui/src/styles/components.css", "an icon drawn inside an image (a data: URI can't read a token)", [
    // The check of a chosen option, and of a chosen picture.
    ['url("data:image/svg+xml,', 2],
  ]),
  ...lines("packages/ui/src/styles/components.css", "a raised hand's mark: white over any camera or sky", [
    "background: #fff;",
  ]),
  ...lines("packages/ui/src/styles/components.css", "the dim over a face being edited: over a picture, not a page", [
    "background: rgba(10, 10, 10, 0.5);",
  ]),
  ...lines("apps/web/src/layout.css", PAPER, [["background: #fff;", 3]]),
  ...lines("apps/web/src/components/live/covers.css", PAPER, ["background: #fff;"]),
  ...lines("apps/web/src/components/live/media/media.css", PAPER, [["background: #fff;", 2]]),
  ...lines("apps/web/src/layout.css", LOGO, ["background: #1c1c1b;", "background: #ffffff;"]),
  ...lines("apps/web/src/components/auth.css", LOGO, ["background: #1c1c1b;", "background: #ffffff;"]),
  ...lines("apps/desktop/src/styles.css", LOGO, ["background: #1c1c1b;", "background: #ffffff;"]),
  ...lines("apps/web/src/layout.css", SKY, ["background: #0a3f9c;", "text-shadow: 0 1px 6px rgba(4, 32, 63, 0.6);"]),
  ...lines("apps/web/src/components/welcome.css", SKY, ["background: #2b74e6;"]),
  ...lines("apps/web/src/pages/onboarding.css", SKY, ["background: linear-gradient(180deg, #4b93ff, #2b74e6);"]),
  ...lines("apps/web/src/pages/new-agent.css", SKY, [
    "background: linear-gradient(180deg, #0b2d55, #04203f);",
    "color: #eef7ff;",
  ]),
  ...lines("apps/web/src/pages/onboarding/shell.css", SKY, [
    "0 8px 18px -6px rgb(0 20 60 / 0.45);",
    "box-shadow: 0 10px 30px -10px rgb(0 20 60 / 0.45);",
    "0 6px 14px -8px rgb(10 30 70 / 0.28);",
  ]),
  ...lines("apps/web/src/components/agents/agent-sidebar.css", SKY, ["background: #a6cbff;"]),
  ...lines("apps/web/src/components/arrival/arrival.css", SKY, [
    "background: #0b1330;",
    ["background: #fff;", 3],
    "color: #151514;",
    "0 0 0 1px #0000001a,",
    ["0 6px 18px -6px #00000059;", 2],
    "background: rgb(255 255 255 / 0.16);",
    "outline: 2px dashed rgb(255 255 255 / 0.8);",
    ["color: #fff;", 3],
    ["background: #ffffff40;", 2],
    "background: #ffffff99;",
  ]),
  ...lines("apps/web/src/components/arrival/welcome-wizard.css", SKY, [
    ["--wiz-sky: rgba(206, 224, 250, 0.84);", 1],
    "--wiz-pixel: rgba(75, 147, 255, 0.24);",
    "--wiz-sky: rgba(8, 12, 28, 0.86);",
    "--wiz-pixel: rgba(43, 83, 173, 0.4);",
    "--wiz-sky: rgba(206, 224, 250, 0.96);",
    "--wiz-sky: rgba(8, 12, 28, 0.96);",
  ]),
  ...lines("apps/web/src/components/new-agent/new-agent-card.css", SKY, [
    "background: #fff;",
    ["background: color-mix(in srgb, var(--trail, #fff) 34%, transparent);", 2],
    ["background: var(--trail, #fff);", 2],
  ]),
  ...lines("apps/web/src/pages/view/view.css", "the agent's cursor, drawn like the pixel agents", [
    "fill: rgb(63 75 208);",
    "fill: rgb(143 155 255);",
  ]),
  ...lines("apps/web/src/layout.css", QR, ["background: #fff;"]),
  ...lines("apps/desktop/src/layer/settings/settings.css", QR, ["background: #fff;"]),
  ...lines("apps/web/src/pages/wiki.css", "Obsidian's brand purple", ["fill: #7c5cff;", "background: #7c5cff;"]),
  ...lines(
    "apps/web/src/components/live/canvas/canvas.css",
    "sticky notes: colors a person picks for a note, the same for everyone who opens the board",
    [
      "--note-yellow: #fdf0b0;",
      "--note-pink: #fbd8e3;",
      "--note-blue: #d5e7fb;",
      "--note-green: #d4efd7;",
      "--note-purple: #e5dbfa;",
      "--note-gray: #ebebe8;",
      "--note-yellow: #4a4020;",
      "--note-pink: #4d2633;",
      "--note-blue: #1e3449;",
      "--note-green: #1f3d27;",
      "--note-purple: #33294d;",
      "--note-gray: #2e2e2c;",
    ],
  ),
  ...lines(
    "apps/web/src/components/code/code.css",
    "the code title's blocks as the design system picked them; under a theme they follow its ok and danger",
    [
      "--add-a: #c9efd6;",
      "--add-b: #d9f6e3;",
      "--add-top-a: #e9fbef;",
      "--add-top-b: #f6fff9;",
      "--add-side-a: #7cc79a;",
      "--add-side-b: #8fd3aa;",
      "--add-ink: #151514;",
      "--add-sig: #1a7f45;",
      "--del-a: #f7ccc7;",
      "--del-b: #fcdcd8;",
      "--del-top-a: #fdeae7;",
      "--del-top-b: #fff5f3;",
      "--del-side-a: #d98980;",
      "--del-side-b: #e39a92;",
      "--del-ink: #b3261e;",
      "--add-a: #17482c;",
      "--add-b: #1c5535;",
      "--add-top-a: #2a7a4c;",
      "--add-top-b: #328a57;",
      "--add-side-a: #0d2c1a;",
      "--add-side-b: #113722;",
      "--add-ink: #eef7f1;",
      "--add-sig: #6fd69a;",
      "--del-a: #4a1f1b;",
      "--del-b: #582621;",
      "--del-top-a: #7a3832;",
      "--del-top-b: #88413a;",
      "--del-side-a: #2c110e;",
      "--del-side-b: #371612;",
      "--del-ink: #f2a79f;",
    ],
  ),
  ...lines("apps/desktop/src/styles.css", "Tailscale's mark", ["fill: #1e1e1f;", "fill: #fff;"]),
  // Scripts.
  ...lines("apps/web/src/pages/onboarding/Shell.tsx", "confetti over the sky", [
    'const CONFETTI = ["#f472b6", "#fbbf24", "#34d399", "#2dd4bf", "#a78bfa", "#ffffff", "#60a5fa"];',
    'color: CONFETTI[i % CONFETTI.length] ?? "#ffffff",',
  ]),
  ...lines("apps/web/src/pages/onboarding/AgentStep.tsx", BRAND, ['brandColor: "#EA4335"']),
  ...lines("apps/web/src/components/StorageSettings.tsx", BRAND, [
    'brandColor: "#F38020"',
    'brandColor: "#569A31"',
    'brandColor: "#E21E29"',
  ]),
  ...lines("apps/web/src/components/ConnectorCatalog.tsx", BRAND, [
    'c === "gmail" ? "#EA4335" : c === "icloud" ? "#3693F3"',
  ]),
  ...lines("apps/web/src/components/BrandArt.tsx", "a service's brand art", [
    'return hex(tokenColor(el, token, "#1e1e1e"));',
    'dark ? "rgba(255,255,255,0.2)"',
  ]),
  ...lines("apps/web/src/components/AgentSetup.tsx", SKY, ['const tones = [top, bottom, "#ffffff", "#ffd36b"];']),
  ...lines("apps/web/src/components/Sky.tsx", SKY, [
    'const NIGHT_NAVY = "#040818";',
    'mix(top, "#ffffff", 0.5), "#ffffff"]',
  ]),
  ...lines("apps/web/src/components/Sky.tsx", "the greeting's clouds by day and stars by night, drawn over its sky", [
    'ink.bright = pixelOf(hour === "day" ? "#ffffff" : "#fff6d6");',
    'ink.dim = pixelOf(mix(deep, "#ffffff", 0.55));',
  ]),
  ...lines("apps/web/src/components/new-agent/SetupBand.tsx", SKY, ['gradientOf(color)[1] : "#fff"']),
  ...lines("apps/web/src/components/lodi-cursor/runner.ts", SKY, [
    'pixelBurst(at, [...tones, "#ffffff"], tones[0] ?? "#ffffff");',
  ]),
  ...lines("packages/ui/src/sky/engine.ts", SKY, [
    'const WHITE = pixelOf("#ffffff");',
    'tokenColor(canvas, o.surface ?? "--bg", "#808080")',
  ]),
  ...lines("packages/ui/src/sky/night.ts", SKY, ['const FLOOR = "#090a0f";']),
  ...lines("packages/ui/src/sky/night.ts", "the agent's night: its stars, drawn over its sky", [
    'bright: pixelOf(mix("#ffffff", top, 0.15))',
    'mid: pixelOf(mix("#ffffff", top, 0.55))',
  ]),
  ...lines("packages/ui/src/components/PixelSky.tsx", SKY, ['const WHITE = pixelOf("#ffffff");']),
  ...lines("packages/ui/src/agent/aura.ts", SKY, ['head: "#ffffff"']),
  ...lines("packages/ui/src/agent/stickers.ts", "a sticker's own shadow, drawn with it", [
    'ctx.fillStyle = "rgba(0, 0, 0, 0.14)";',
  ]),
  ...lines("packages/ui/src/icons/data.ts", "an icon's own ink when its data names none", ['color : "#0e1a2b"']),
  ...lines("apps/web/src/components/arrival/FeedbackDialog.tsx", "pixel art", [
    'fill={cell === "#" ? "#151514" : "#fff"}',
  ]),
  ...lines("apps/web/src/components/live/peers.tsx", "the words on a collaborator's own color", [
    'const TAG_INKS = ["#ffffff", "#10141a"] as const;',
  ]),
  ...lines("apps/web/src/components/live/media/marks.ts", "a mark drawn over a picture: white with a dark edge", [
    'g.strokeStyle = "rgba(0,0,0,0.55)";',
    'g.strokeStyle = "#ffffff";',
  ]),
  ...lines("apps/web/src/components/live/rich/schema.ts", "a document's own black and white, read as no color", [
    'return hex === "#000000" || hex === "#000" || hex === "#ffffff" || hex === "#fff" ? null : hex;',
  ]),
  ...lines("apps/web/src/components/live/document/schema.ts", "a document's own black and white, read as no color", [
    'return hex === "#000000" || hex === "#ffffff" ? null : hex;',
  ]),
  ...lines("apps/web/src/components/artifacts/HtmlFrame.tsx", "inside an artifact's own page, not the app's", [
    "::-webkit-scrollbar-thumb{border:2px solid transparent;",
    "::-webkit-scrollbar-thumb:hover,::-webkit-scrollbar-thumb:active{",
    "@supports not selector(::-webkit-scrollbar){",
  ]),
  ...lines("packages/ui/src/org-logo.ts", LOGO, [
    'export const LOGO_PLATES = { darkInk: "#ffffff", lightInk: "#1c1c1b" } as const;',
  ]),
  ...lines("apps/desktop/src/styles.css", "the Mac's notch: hardware, black in every theme", [
    ["color: #f2f2ef;", 3],
    ["color: #7c7c77;", 2],
    "color: #5fc48a;",
    "color: #e9b04f;",
    ["color: #aaaaa5;", 3],
    "background: #7fb0f0;",
  ]),
];

/**
 * The lines left once the drawings and `FIXED` are taken out: each entry takes out at most `times` lines, so a
 * new line with the same text still counts.
 */
export function withoutFixed<T extends { file: string; line: number; text: string }>(hits: T[]): T[] {
  const left = new Map(FIXED.map((f) => [f, f.times]));
  // A line with several colors is one hit per color: it is taken out once, with all of them.
  const taken = new Set<string>();
  return hits.filter((h) => {
    if (DRAWINGS.includes(h.file)) return false;
    const key = `${h.file}:${h.line}`;
    if (taken.has(key)) return false;
    const entry = FIXED.find((f) => f.file === h.file && h.text.includes(f.text) && (left.get(f) ?? 0) > 0);
    if (!entry) return true;
    left.set(entry, (left.get(entry) ?? 0) - 1);
    taken.add(key);
    return false;
  });
}
