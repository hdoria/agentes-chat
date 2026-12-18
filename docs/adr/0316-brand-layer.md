# 0316. A brand of one's own: the product's name, art and legal texts set by configuration

- Status: Accepted
- Date: 2026-12-17
- Extends: `TRADEMARKS.md` (a public fork needs its own name, logo, app icon and bundle ID), ADR 0179 (the app icons),
  ADR 0194 (a registered host's look before sign-in), ADR 0249 (the installable web app)
- Code: `packages/i18n/src/brand.ts` (`Brand`, `DEFAULT_BRAND`, `applyBrand`, `SHORT_NAME_KEYS`); config
  `packages/config/src/schema.ts` (`BRAND_DIR`); the folder read and checked at start in `apps/server/src/brand.ts`
  (`loadBrandKit`, `brandLegal`), handed to the routes as `AppDeps.brand`; tests `packages/i18n/test/brand.test.ts`,
  `apps/server/test/brand-kit.test.ts`

## Context

`TRADEMARKS.md` lets anyone run agentes.chat with its branding, and asks a public fork that publishes the apps to
use a name, a logo, an app icon, a store listing and bundle IDs of its own, while keeping "Based on agentes.chat by
AGENTESCHAT, LLC" on its About screen. Today the name is written into about 600 strings in 14 languages, the logo
and the agent mark are drawn in code, the icons come from one generator, the phone's bundle ID and display names are
fixed in `apps/mobile/app.config.ts` and its plugins, and the legal pages are AGENTESCHAT, LLC's own documents. A
fork that renames all of this by hand conflicts with every upstream change it merges afterwards.

## Decision

1. **One brand object.** `Brand` (`packages/i18n/src/brand.ts`) holds the product's name (`agentes.chat`) and its
   short name (`agentes`). `DEFAULT_BRAND` is today's. Every surface reads the brand from where it is decided and
   applies it once; with the default brand nothing changes, byte for byte.
2. **A brand is a folder.** `BRAND_DIR` names it: `brand.json` (`name`, `shortName`, `accent`; other keys are left to the tools
   that write the folder), `art/` and `legal/`. One variable, so a server that runs for someone else is set up by
   copying a folder. The server reads it once when it starts and refuses to start, naming every problem at once, when
   it is incomplete.
3. **Where the brand is decided.** The server, from its folder, for everything it writes
   (emails, pushes, `serverText`) and for the web app it serves, which gets the brand on its page before its strings
   load (a `<meta name="agentes-brand">` the server writes, readable under any content policy). The desktop app's
   window shows that site, so it follows the server. The phone app and the desktop app's own shell are built for one
   brand: their build reads the same variables, since a phone app may talk to any server.
4. **Text: one substitution, at load time.** `applyBrand(strings, brand)` replaces the product's name where it is the
   name: `agentes.chat` not joined to a letter, a digit, `.`, `/`, `@` or `-`, so addresses (`app.agentes.chat`,
   `docs.agentes.chat`) and emails keep working. The bare short name is replaced only in the keys listed in
   `SHORT_NAME_KEYS`: in Portuguese and Spanish "agentes" is also the plain word for agents, and technical names
   (`agentes-runner`, `~/.agentes`, the `agentes` MCP server) must never change. Strings stay written as they are;
   nothing in the translation workflow changes.
5. **Art.** `art/` holds files with fixed names (`logo.svg`, `mark.svg`, `icon-1024.png`, `favicon.svg`, `og.png`,
   `email-logo.png`); any may be missing, and agentes.chat's stands in for it. The server serves it at
   `/brand/*`; the logo components draw it instead of the agent mark; the icon generator takes its icon as the source.
   The product's own art (the agents' faces, stickers, the design tokens) is the product, not the brand, and stays.
6. **Legal texts are the operator's.** A server with a brand of its own serves the terms and the privacy policy of
   whoever runs it, from `legal/` (`terms.<language>.json`, `privacy.<language>.json`, in the shape of
   `packages/i18n/src/legal/types.ts`; a language it lacks shows its English, else its first), and refuses to start
   without at least one of each. AGENTESCHAT, LLC's documents
   describe its own company, law, sales and sub-processors: with another name swapped in they would be false
   statements by someone else, so they are shown only under the default brand.
7. **The attribution stays.** The About screen keeps "Based on agentes.chat by AGENTESCHAT, LLC" and the source link
   (`SOURCE_URL`) under every brand: `settings.about.basedOn` is left out of the substitution.
8. **What does not change.** The phone's URL scheme (`agenteschat://`), which every sign-in and connector return of the
   server names and which nobody sees; code namespaces (`chat.agentes.*` native modules, `@agenteschat/*`). Two apps
   on one phone, the official one and a fork's, then share the scheme, and a return may open the other one: making the
   scheme configurable is left for later.

9. **A relay for the installations it was given to.** Whoever runs one phone app for many servers of theirs sends
   every push through their own server as the relay (ADR 0152). `PUSH_RELAY_JOIN_TOKEN` keeps that relay to those
   servers: with it the relay takes a registration only with the header `x-push-relay-join` (compared in constant
   time, 403 `not_allowed`, never retried), and a server that sends through a relay brings it when it registers.
   Unset, the relay takes every installation, as before.
10. **Where the brand reaches.** `/brand/<file>` serves `art/` (its fixed list only); the page points its icons,
    share picture and loading picture there or drops them, and the icon names browsers ask at the root answer the
    brand's file or nothing. The kit's `Logo` and `LogoMark` draw the brand's art, else its name and initial
    (`setBrandArt`), and the web turns the person's pick of agentes.chat's app icons off. Emails carry
    `email-logo.png` (its size read from the PNG) or the name. `/terms` and `/privacy` show `legal/`
    (`GET /api/legal/{kind}`), and the sign-in screens link there.
11. **Color.** `accent` (`"#rrggbb"`, optional) is the brand's color, made the way a workspace's accent is (ADR 0193,
    `accentPalette`): the web paints it for both themes in a stylesheet (`setBrandAccent`) under every page, and a
    workspace that picked its own paints over it inline. A brand adds no other color: the design system's other tokens
    stay, so a brand's pages read as the same product. The phone app takes its brand from its build and keeps the
    workspace's accent alone.

## Consequences

- A fork renames itself with a folder and one variable, and its apps with build variables, with no edit to shared
  code, so merging upstream stays clean.
- Tests run every language through `applyBrand` with a made-up brand: no product name left outside an address, every
  placeholder and tag intact, the default brand returned unchanged, and every key in `SHORT_NAME_KEYS` present.
- A new string that names the product short ("Open agentes") is replaced only once its key joins
  `SHORT_NAME_KEYS`; the test that fails on an unlisted bare name in English keeps the list honest.
