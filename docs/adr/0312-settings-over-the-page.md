# 0312. Settings open as a modal over the page

- Status: Proposed
- Date: 2026-12-14

## Context

On the web, Settings were pages of their own (`/org/<org>/settings`, `/org/<org>/settings/<section>`): opening them
left the conversation, the issue or the file the person was on, and closing them meant finding the way back. Settings
are a short visit made from the middle of other work: change a preference, add a key, invite someone, then carry on.

T3 Code and other desktop apps open their settings over the work instead: a large window with the sections on its
left, and the page under it as it was once it closes.

## Decision

1. Settings open as a large dialog over the page the person is on: the kit's `Dialog` with size `page`, 1100 by 760 at
   most and one size whatever section it shows, so moving between sections moves no edge; the whole screen on a phone
   width (760 and under).
2. The page's address says it: `?settings=<section>` on that page's own address, with what the section reads (an OAuth
   return's `connected`, `account`, `tab` and the rest of the settings routes' search). Closing them (the ×, Esc, the
   scrim) takes those off the address, and the page under them is as it was; Back works as it did.
3. The dialog's top bar reads "Settings / <section>", with the section's own actions (an invite, a new key) and the
   close. The sections' list stands on its left, and the section scrolls beside it on its own. On a phone the list is
   the strip over the section, as on the page.
4. The old addresses still work. `/org/<org>/settings` and `/org/<org>/settings/<section>` redirect to the modal over
   the page the router last showed, or over Home when there is none (a link opened from outside the app, another
   workspace's page, a settings subpage). They keep their search (OAuth returns, `?paid=1`, `?connect=ai`,
   `?account=…`) and their hash (`#jev`), so links in mail, notices, the phone app and older OAuth clients land where
   they did.
5. Subpages stay pages: a device, a computer, a role.
6. A side pane a section opens (Audit's detail) and the Vault's bulk bar float inside the dialog, within its focus trap
   and its clicks. Esc closes the pane first, then Settings.
7. Web only. The phone app keeps its own Settings screens.

## Consequences

A page dialog is drawn in the render that opens it (`atOnce` on the kit's `DialogShell`), not one render later as a
portal waits for its first mount, and Settings' code and the server settings they read are fetched before an address
that opens them lands. A second dialog the same address opens (`?connect=ai`) then comes up after them and stacks
on top. Two dialogs that came up in one go would each hide the other from a screen reader.

The banner of a workspace being deleted stays on the page, under the modal, while Settings are open: it shows again
as they close.

Tests that asserted the page form now read the address as `?settings=<section>` over a page, find the section's title
on the dialog's top bar, and ignore the Settings dialog when they check that no other dialog is open.
