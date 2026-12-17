# 0311. Color themes: named colors over the design system's roles

- Status: Proposed
- Date: 2026-12-14
- Extends: the design system's tokens (`packages/ui/src/styles/tokens.css`), [0193](0193-a-workspaces-accent-color.md)
  (a workspace's accent)
- Code: roles, derivations and parser `packages/tokens/src/theme.ts` (`THEME_ROLES`, `parseTheme`, `themeStylesheet`);
  shipped themes `packages/tokens/src/themes.ts` (`BUILT_IN_THEMES`); web `apps/web/src/lib/theme.tsx`,
  `components/ThemeColors.tsx`, the boot script in `apps/web/index.html`; kit `packages/ui/src/theme.ts`
  (`switchThemeColors`, `tokenColor`); counters `scripts/ui-counters.ts` (`color-raw`, `color-raw-script`),
  `scripts/fixed-colors.ts`, `scripts/themeable-colors.ts`; guide `docs/design/themes.md`; tests
  `packages/tokens/test/theme.test.ts`, `scripts/fixed-colors.test.ts`, `scripts/ui-counters.test.ts`,
  `packages/ui/test/token-color.test.ts`

## Context

People ask for the app in other colors: a darker or warmer page, the palettes they already use in their editor and
terminal. The design system has one set of colors per mode, and hundreds of colors written straight into component
sheets and scripts, which no setting could reach. A theme system that lets a file carry free CSS would reach them, but
it would also restyle parts, break the layout checks, and leave nothing to check a theme's contrast against.

## Decision

1. **A theme names colors for the design system's roles, nothing else.** A theme file is JSON: `version`, `id`,
   `name`, `colors` (both modes), `light` and `dark` (one mode each, over `colors`). Its keys are a closed list of
   roles (`THEME_ROLES`: surfaces, lines, words, the agent family, the states, code and terminal colors) and every
   value is hex (`#rgb`, `#rrggbb`, `#rrggbbaa`). An unknown role, a value that isn't hex or a shipped theme's id is a
   mistake; `parseTheme` lists every mistake at once, by field, and nothing applies until there are none. There is no
   free CSS: the app builds the stylesheet (`themeStylesheet`) from the roles.
2. **Seeds, with derived roles that keep contrast.** Most themes set four seeds per mode: the page (`bg`), the words
   (`ink`), the agent color (`agent`) and amber (`warn`). A role a theme leaves out keeps the design system's value or,
   when its seed moved, follows it, worked out to plain hex in OKLab: grays keep 4.5:1 on every page they sit on, the
   second ink 7:1, the agent family is derived as a workspace's accent is (0193 §2), `on-ok` takes whichever of white,
   the page or the ink reads best. A code color left out keeps its hue and moves in lightness to 4.5:1. The test checks
   that every shipped theme keeps its words readable in both modes.
3. **Themes of one mode.** A theme may name an `appearance` (`"light"` or `"dark"`) and draw that mode only. While it
   is picked the app shows that mode from the first paint and Settings › Appearance holds the light and dark choice,
   which comes back with the next theme. A block for the other mode is a mistake.
4. **Shared as a file.** Settings › Appearance › Colors shows every theme as a small window in its colors and applies
   a pick at once, on this browser. A theme of one's own starts from Copy theme file (the current theme, as JSON) and
   comes back by pasting it into Add theme. No server state, no migration: the pick, the added themes and the built
   stylesheet live in the browser's storage, and `index.html` lays the stylesheet on before the first paint. The app
   ships eight themes besides the design system's own (`BUILT_IN_THEMES`), Dracula and Tokyo among them.
5. **Syntax and terminal colors are roles.** The code colors and the sixteen ANSI colors move into `tokens.css`, with
   the selection, so a theme sets them and the web's terminal, and the phone's terminal page, read the same set instead
   of a copy.
6. **The accent still wins.** A workspace's accent (0193) paints the agent family over every theme. Without one, the
   agents with no color of their own and the sky art take the theme's agent color, through the same `setSkyColors`.
7. **Every literal color is themed or listed.** Components mix their shadows, highlights and gray plates from three
   new roles, `shade` (the design system's warm black in light, black in dark), `shine` and `neutral`, so a
   theme can tint them. The UI counter `color-raw` counts literal colors in stylesheets outside `tokens.css`, and
   `color-raw-script` the hex and `rgb()` colors in the apps' and the kit's scripts; both start at 0 and, as every UI
   counter, may only go down. A color that means itself (paper, a QR code, a mask, a brand, the agents' sky and its
   pixel art, a picker's hues) is listed in `scripts/fixed-colors.ts` with its reason, by line and the number of lines
   with that text, or as a whole file that draws something else; `fixed-colors.test.ts` checks the list against the
   code. `scripts/themeable-colors.ts` turns new literal colors into tokens by rules and changes nothing on a second
   run.

## Consequences

- The default theme is the design system: with no theme picked the app looks as before, within a few levels of a
  channel, except where a light-mode mix toward pure black now goes toward the design system's warm black (`--shade`):
  shadows, and some text and marks darkened that way, up to 20 of 255.
- A theme can't move a part, hide one or lower its words' contrast below the derived floor of a role it left out; a
  role it sets itself is its author's choice.
- A new color in a stylesheet or a script fails the UI counters until it is a token or listed with its reason.
- The desktop app shows the web, picker included. The phone paints no theme yet and keeps the design system's colors;
  the roles and their derivations live in `@agenteschat/tokens`, so it can paint the same file later.

## Left out

- Free CSS in a theme, fonts, radii and spacing.
- Themes kept on the server and shared across a workspace; a workspace's color stays its accent (0193).
- A theme picker on the phone.

## Alternatives considered

- A theme file with free CSS, as some editors allow: it can restyle anything, and nothing can check its contrast or
  keep it inside the kit's rules.
- Storing every derived role in the file: the derivation would freeze at writing time and themes would drift from
  the design system as it changes. Seeds and one shared function keep them on the same rules.
