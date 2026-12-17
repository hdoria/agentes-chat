# 0316. A brand of one's own: the product's name, art and legal texts set by configuration

- Status: Accepted
- Date: 2026-12-17
- Extends: `TRADEMARKS.md` (a public fork needs its own name, logo, app icon and bundle ID), ADR 0179 (the app icons),
  ADR 0194 (a registered host's look before sign-in), ADR 0249 (the installable web app)
- Code: `packages/i18n/src/brand.ts` (`Brand`, `DEFAULT_BRAND`, `applyBrand`, `SHORT_NAME_KEYS`); config
  `packages/config/src/schema.ts` (`BRAND_NAME`, `BRAND_SHORT_NAME`, `BRAND_ASSETS_DIR`, `BRAND_LEGAL_DIR`); the rest
  is named in each step below as it lands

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
2. **Where the brand is decided.** The server, from `BRAND_NAME` and `BRAND_SHORT_NAME`, for everything it writes
   (emails, pushes, `serverText`) and for the web app it serves, which gets the brand on its page before its strings
   load (a `<meta name="agentes-brand">` the server writes, readable under any content policy). The desktop app's
   window shows that site, so it follows the server. The phone app and the desktop app's own shell are built for one
   brand: their build reads the same variables, since a phone app may talk to any server.
3. **Text: one substitution, at load time.** `applyBrand(strings, brand)` replaces the product's name where it is the
   name: `agentes.chat` not joined to a letter, a digit, `.`, `/`, `@` or `-`, so addresses (`app.agentes.chat`,
   `docs.agentes.chat`) and emails keep working. The bare short name is replaced only in the keys listed in
   `SHORT_NAME_KEYS`: in Portuguese and Spanish "agentes" is also the plain word for agents, and technical names
   (`agentes-runner`, `~/.agentes`, the `agentes` MCP server) must never change. Strings stay written as they are;
   nothing in the translation workflow changes.
4. **Art: a folder.** `BRAND_ASSETS_DIR` names a folder of files with fixed names (the logo, the mark, the app icon at
   1024, the favicon, the share image, the email logo, the splash and the notification icon). The server serves it at
   `/brand/*`; the logo components draw it instead of the agent mark; the icon generator takes its icon as the source.
   The product's own art (the agents' faces, stickers, the design tokens) is the product, not the brand, and stays.
5. **Legal texts are the operator's.** A server with a brand of its own serves the terms and the privacy policy of
   whoever runs it, from `BRAND_LEGAL_DIR` (one document per kind and language, in the shape of
   `packages/i18n/src/legal/types.ts`), and refuses to start with a brand but without them. AGENTESCHAT, LLC's documents
   describe its own company, law, sales and sub-processors: with another name swapped in they would be false
   statements by someone else, so they are shown only under the default brand.
6. **The attribution stays.** The About screen keeps "Based on agentes.chat by AGENTESCHAT, LLC" and the source link
   (`SOURCE_URL`) under every brand: `settings.about.basedOn` is left out of the substitution.
7. **What does not change.** The phone's URL scheme (`agenteschat://`), which every sign-in and connector return of the
   server names and which nobody sees; code namespaces (`chat.agentes.*` native modules, `@agenteschat/*`). Two apps
   on one phone, the official one and a fork's, then share the scheme, and a return may open the other one: making the
   scheme configurable is left for later.

## Consequences

- A fork renames itself in its `.env` and its build variables, with no edit to shared code, so merging upstream stays
  clean.
- Tests run every language through `applyBrand` with a made-up brand: no product name left outside an address, every
  placeholder and tag intact, the default brand returned unchanged, and every key in `SHORT_NAME_KEYS` present.
- A new string that names the product short ("Open agentes") is replaced only once its key joins
  `SHORT_NAME_KEYS`; the test that fails on an unlisted bare name in English keeps the list honest.
