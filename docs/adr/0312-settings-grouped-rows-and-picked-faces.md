# 0312. Settings as sections over rows in one box; the type face and the icons as a person's choice

- Status: Proposed
- Date: 2026-12-14
- Code: `packages/ui/src/styles/grouped.css` (`.ac-grouped`), `apps/web/src/pages/SettingsPage.tsx`; the faces
  `apps/web/src/typefaces.css`, `apps/web/index.html`'s boot script, `apps/web/src/lib/theme.tsx`,
  `apps/web/src/components/AppearanceSettings.tsx`; the icons `packages/ui/src/icons/set.ts`, `phosphor.ts`,
  `phosphor-names.ts`, `packages/ui/scripts/phosphor-icons.ts`; tests `packages/ui/test/icon-set.test.tsx`,
  `apps/web/test/typeface-and-icons.test.tsx`

## Context

Settings is the web app's longest page of one kind of thing: rows, each a label and its control, in cards. The cards
were boxes with a title inside, and the rows inside them were grouped by space only, as the design system asks
everywhere (G9: no drawn divider between groups, `apps/web/test/spacing-ratchet.test.ts`). On a wide page a row's
label sits far from its control at the other end, and with nothing between the rows the eye can slip from one row's
label to the next row's control. The page's own title was as large as a page's that holds content, over a page of
small controls.

The app reads in Source Sans 3 and draws its own icons, on a 20 grid with a 1.6 stroke. Some people read better in
another face, or know another icon set from the other tools they work in. Neither could be changed.

## Decision

1. **Settings draws its sections over rows in one box.** A kit context, `.ac-grouped`, set on the Settings page: a
   card is a section, not a box, its title (14/600) over its rows; the rows are one box (the raised surface, the
   line colour around it, `--radius-sm`) with a hairline between each row; a row's title in 500 and its line under it
   in 12/20; the page's title a quiet 16/600, nearer the top. Only the Settings page sets the class, and the kit's
   cards and rows elsewhere are unchanged.
2. **The hairline between rows is an exception to G9, on purpose.** Grouping by space stays the rule. Inside one box
   of rows of the same kind, each a label and its control across a wide page, a line between rows is what lets the
   eye follow one row from its label to its control. The exception is one rule in one file
   (`.ac-grouped .ac-setrows > * + *` in `grouped.css`), with the reason beside it, and is counted in the `hairlines`
   counter (`apps/web/test/ratchets/hairlines.json`, `grouped.css: 1`), so any other divider still fails.
3. **The face and the icon set are a person's choice, and the product's own is the default.** Settings › Appearance
   gets two choices kept on the device: Font (Source Sans, the app's own, or Inter) and Icons (the app's own, or
   Phosphor). With nothing picked, nothing changes: no attribute on `<html>`, no other face downloaded, the kit's own
   icons.
4. **A pick is laid on before the first paint.** index.html's boot script reads `agentes.typeface` (`inter`) and
   `agentes.iconSet` (`phosphor`) and sets `data-typeface` and `data-icons` on `<html>`; any other value is the app's
   own. The web app's `ThemeProvider` starts from what the script laid on and keeps both in step.
5. **Inter's set.** `typefaces.css` changes only the face variables under `:root[data-typeface="inter"]`: Inter for
   words and titles (at its own size, with no size adjustment, and the dialog title's measured middle), IBM Plex Mono
   for code in a conversation, JetBrains Mono kept in the code editor and the terminal; Japanese, Korean and Chinese
   keep their system faces after it. All are self-hosted through `@fontsource` (OFL-1.1), as the app's own faces
   are; a face is downloaded only once a rule uses it.
6. **Phosphor through the one `Icon`.** The kit's `Icon` draws Phosphor's regular weight (MIT) for a name that has a
   match while the set is on, and the kit's own drawing for the rest: the agent, the engines' marks, the spinner and
   the names Phosphor has nothing close for (15 of 209). `phosphor-names.ts` maps each kit name (a new name fails the
   type check until it is mapped or set to null); `scripts/phosphor-icons.ts` writes `phosphor.ts` from
   `@phosphor-icons/core`, which is not a dependency, so the kit carries only the drawings it uses. The set is held
   in the kit (`setIconSet`, `useIconSet`), so icons already drawn change with it.
7. **The catalog** gets Font and Icons globals, the app's own by default, to picture the other choices.

## Consequences

Settings reads as a list of boxes of rows, on the web, the desktop app's window and a phone-width browser. The
phone's settings already draw the system's grouped lists (`apps/mobile/src/ui/Grouped.tsx`) and need no change.

Every other screen looks as before for anyone who keeps the app's own face and icons. A person who picks Inter or
Phosphor gets them everywhere the web app draws, and only on that device. The phone keeps the system's face and its
own icons.

A new icon in the kit needs a line in `phosphor-names.ts` and a run of the script, or a null that keeps its own
drawing. Inter's set is measured where the app measures its own face (`--title-cap-mid`); a new measurement of that
kind needs Inter's value too.
