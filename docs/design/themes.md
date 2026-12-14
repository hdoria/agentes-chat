# Themes

A theme is a file of colors laid over the design system's tokens (`packages/ui/src/styles/tokens.css`). It names only
the colors it changes. Everything else keeps the design system's value, or follows a color the theme moved.

The code is `packages/tokens/src/theme.ts` (the roles, the derivations, the parser) and
`packages/tokens/src/themes.ts` (the themes the app ships). The web app applies a theme in `apps/web/src/lib/theme.tsx`
and picks it in Settings › Appearance › Colors (`apps/web/src/components/ThemeColors.tsx`).

## The file

```json
{
  "version": 1,
  "id": "harbor",
  "name": "Harbor",
  "colors": { "agent": "#0b6e8a" },
  "light": { "bg": "#f5f9fb", "ink": "#0d1d26" },
  "dark": { "bg": "#0a141a", "ink": "#e3eef3", "agent": "#4cc3e6" }
}
```

- `id`: lower-case letters, digits and hyphens, at most 48. The ids of the themes the app ships are taken.
- `name`: what the picker shows, at most 48 characters.
- `colors`: both modes. `light` and `dark`: one mode each, over `colors`.
- `appearance` (optional): `"dark"` or `"light"` for a theme that draws one mode only, like Dracula and Tokyo. While
  it is picked the app shows that mode and Settings › Appearance holds the light and dark choice, which comes back
  with the next theme. Its colors go in that mode's block (or `colors`); the other mode's block is a mistake.
- Every value is hex: `#rgb`, `#rrggbb`, or `#rrggbbaa` for a see-through color.

The order is fixed, the last wins: the design system, `colors`, then `light` or `dark`. A workspace's accent (ADR 0193)
still paints the agent family over all of them.

`parseTheme` lists every mistake at once, each with its field (`light.bg: not a hex color`). An unknown role is a
mistake, never skipped, so a typo can't change nothing in silence.

## Start from seeds

Most themes need three colors per mode. These are the seeds:

| Role | What it is | What follows it |
| --- | --- | --- |
| `bg` | The page | the cards (`raised`, `raised-2`), the wells (`sunken`), the sidebar (`side`), the panes, the glass |
| `ink` | The words | the lines (`line`, `line2`, `line-strong`), the grays (`ink2`, `muted`, `faint`) |
| `agent` | The one color with a meaning: agents, mentions, links, the main button | `agent2`, `agent-soft`, `on-agent` |
| `warn` | Amber: what waits on you | `warn-soft` |

Derived grays keep 4.5:1 on every page they sit on (`bg`, `raised`, `pane`, `side`): when the theme's page is darker
than the design system's, they move toward the ink until they read. The agent color does the same: it moves in
lightness only, as little as needed, to read on the theme's page and to carry its on-color.

## Every role

A theme may set any of these (`THEME_ROLES`), by its CSS name without the `--`:

- Surfaces: `bg`, `raised`, `raised-2`, `sunken`, `side`, `pane`, `side-hover`, `side-chosen`, `glass`, `glass-solid`,
  `chosen-bg`, `plate`, `plate-soft`, `scrim`.
- What components mix their own shadows, highlights and gray plates from: `shade`, `shine`, `neutral`.
- Lines: `line`, `line2`, `line-strong`.
- Words: `ink`, `ink2`, `muted`, `faint`.
- The agent color: `agent`, `agent2`, `agent-soft`, `on-agent`.
- States: `ok`, `on-ok`, `warn`, `warn-soft`, `on-warn`, `danger`, `info`. Left out, `on-ok` follows a moved `ok`:
  white, the page or the ink, whichever reads best on it.
- Code: `code-keyword`, `code-string`, `code-number`, `code-function`. Left out, each keeps the design system's hue
  and moves in lightness until it reads at 4.5:1 on the theme's pages.
- Terminal: `term-selection` and the sixteen ANSI colors, `ansi-black` to `ansi-white` and `ansi-bright-black` to
  `ansi-bright-white`. The web terminal and the phone's read them.

Shadows and pressed states are not colors a theme sets: they stay the design system's.

## From a T3 Code theme

T3 Code's theme files name surfaces differently and in OKLCH; ours are hex. Convert each color to hex and map:
`canvas` → `bg`, `surface` → `raised`, `surfaceRaised` → `raised-2`, `terminalBackground` or `codeBackground` →
`sunken`, `sidebar` → `side`, `sidebarRowHover` → `side-hover`, `sidebarRowSelected` → `side-chosen`, `border` →
`line`, `text` → `ink`, `textMuted` → `muted`, `accent` (or `messageAction` when the accent is a gray) → `agent` with
its foreground as `on-agent`, `error` → `danger`, `warning` → `warn`, `update` → `info`; `appearance` stays. Leave a
gray out when it reads below 4.5:1: the derived one keeps it readable. A theme's `css` has no place here.

## Making one

1. Settings › Appearance › Colors, pick the theme closest to what you want, then Copy theme file.
2. Change its id, its name and its colors. Seeds first; add a role only where the derived one reads wrong.
3. Add a theme, paste the file, Add theme. It applies at once and stays on this browser.

A theme for everyone who uses the app goes in `BUILT_IN_THEMES`, with its name in `packages/i18n` (`themes.names.<id>`).
The test `packages/tokens/test/theme.test.ts` checks that every shipped theme keeps its words readable in both modes.

## For an agent writing a theme

Read this file, then write the JSON above. Use seeds only unless asked for more. Check it with `parseTheme` from
`@agenteschat/tokens/theme` and keep every value hex. Never write CSS for a theme: the app builds the stylesheet
(`themeStylesheet`) from the file.

## Colors that don't follow a theme

A color written in a stylesheet or a script instead of a token can't follow a theme. Two UI counters
(`scripts/ui-counters.ts`) count them and only let the count go down: `color-raw` for stylesheets, `color-raw-script`
for the apps' and the kit's scripts. Both are 0.

What stays literal on purpose is listed in `scripts/fixed-colors.ts`, each with why: whole files that draw something
else (`DRAWINGS`: the agents' sky and its pixel art, brands and flags, install scenes, the palettes a person picks
for their own text and shapes) and single lines (`FIXED`: paper is white, a QR code is dark on white, a mask's
black, the Mac's notch, a logo's plate). Each line says how many times its text appears, so one more line with it
still counts; `scripts/fixed-colors.test.ts` checks the list against the code.

`scripts/themeable-colors.ts` turns new literal colors into tokens by rules (a value equal to a token of its mode,
black, white and a plate's gray, see-through ink, shadows). Run it with `--write` after a stylesheet changes: it changes
only the new colors, and a second run changes nothing. What its rules can't decide goes in its
`FIXES`, or, when the color means itself, in `fixed-colors.ts`.

A drawing in script reads a token with `tokenColor` (`@agenteschat/ui`): the color as the browser paints it, mixes
worked out, as "#rrggbb". A raw `getPropertyValue` gives the mix's text, which a canvas can't paint.
