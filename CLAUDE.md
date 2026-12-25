# agentes.chat

@AGENTS.md

This file loads into every request: with `AGENTS.md` it stays under 12 KB (`bun run check:boundaries` fails past it). A feature's details go on its line in `docs/map/`.

Product name in code and docs: **agentes.chat**. Package scope `@agenteschat/*`. Bun + Hono + Drizzle on the server, Vite + React + TanStack on the web, Bun's native WebSocket, Better Auth (ADR 0011). AGPL-3.0-only, outside contributions under the same license, no `ee/` directory (ADR 0002); `packages/setup` is the one MIT package. Self-hosting is docker-compose and free (`SELF_HOSTING.md`); agentes.chat Cloud runs this same image, configured by env vars.

## Concepts

- Organization (multi-tenant): everything has an `org_id`. The organization's context goes into every agent's prompt.
- Agent: role, instructions, model, credential, connectors and scopes, budget, responsible person.
- Provider credentials live at the organization level, encrypted; an agent points at one (or at the platform key).
- Router: a cheap, fixed model decides who answers (0 to 2 agents). It never grants permissions.
- Connectors in two layers: the organization connects an MCP server once; each agent gets a subset of its scopes.
- Sensitive actions (merge, deploy, rollback) become a human approval request in the chat, except for an agent whose Approvals are set to "Nunca perguntar" (Never ask), which asks for nothing, and for a kind of action a person approved for good with "Aprovar sempre" (ADR 0173).

## Non-negotiables

- PostgreSQL is the only required dependency (no Redis/BullMQ in core). Jobs = Postgres outbox, in-process workers (ADR 0005). Any other external service is optional, switched on by an env var behind an interface or module (swappable adapters).
- `apps/` and `packages/` never import `ee/` or any cloud package (`bun run check:boundaries`). Contributions merged before the contributor license agreement (`CLA.md`, ADR 0180) are held only under the AGPL, so anything in the server process must still be AGPL: Cloud-only behavior is public code switched on by env vars (through `AgentesModule` and adapters) or a separate service over the network, never a private in-process module (ADR 0002 §5). The server knows no plan, price or currency (ADR 0079).
- Every tenant-owned table has `org_id` (a test enforces it).
- Never expose keys to a client: every model and MCP call goes through the backend.
- Model calls go only through the Model Gateway (`packages/engine/src/gateway.ts`): budget checked before the call, tokens and cost recorded with `org_id` and `agent_id`. Provider keys are encrypted per org (envelope encryption) and never returned to clients (ADR 0007).
- Env vars only in `packages/config/src/schema.ts`, then `bun run docs:env` (regenerates `.env.example`).
- Committed migrations are immutable: any change goes in a new migration (`bun run db:generate <name>`). Import Drizzle operators from `@agenteschat/db`, never `drizzle-orm`.
- Real credentials go only in `.env`. Local development uses its own `DATABASE_URL`, never a production one. Tests use the fake model provider (`@agenteschat/providers/testing`), never a real one.
- Every file is public, comments included: cite the ADR or state the reason itself, never an internal planning id, prototype screen or internal name (`bun run check:boundaries` fails on them).
- A new architecture decision, or a change to one, gets an ADR in `docs/adr/`.

## Security rules a change can break without noticing

- **Outside text** (web, mail, files, databases) reaches a model only inside an envelope over `neutralizeUntrusted`: `untrustedBlock` (`packages/engine/src/untrusted.ts`), or the browser's, mail's and databases' own. The apps never load an address an agent wrote (ADR 0217). An outside SVG is rebuilt by `sanitizeSvg`; a web picture comes through `fetchWebPicture`, which guards every hop.
- **Whose words count** (ADR 0250): `ownTyped` in `message-origin.ts` is the one rule for what may teach an agent or grant anything. A new path that posts as a person from outside our apps passes its `origin`.
- **Rights**: a check on one agent reads `audience.ts` (`managesAgent`, `editsAgent`), never the workspace's key alone: except for owners and administrators, `manage_agents` reaches only agents whose audience takes the person or that have no owner. Others are `can(membership, key)` / `requirePermission`. Administrators read every channel (`requireChannelAccess`), never a direct conversation.
- **What a run may do** is one table, `tools/run-policy.ts`, enforced by the Tool Gateway on every brain (a computer's commands: `command-policy.ts`); who is behind a run is one gate, `authority.ts` (ADR 0053). Whatever starts work checks the workspace's standing first (`standingRefusal`, `workRefusal`, `openOrg`).
- **Confidential threads** (ADR 0190): `tools/confidential-lock.ts` refuses a new tool that acts until its name is on the list, and lets a built-in read pass, so one whose query leaves the server goes in `READS_OUT`. What the server writes for a run names it (`forRunId`), so it is sealed; what a run writes there holds no live link (`inertLinks`).
- **Operator API** (ADR 0056): facts only, never content or a secret; a reason is a number, an id or a word checked against its list in the code (`listedOf`; its shape alone is not enough), never text. The read-only token opens every GET outside `/review/`. Content comes only from the review blocks and the reveal door, each read recorded first and masked whole before it is cut (`redactCredentials`). `operator-canary.test.ts`, `operator-reveal.test.ts` and the committed `operator-openapi.json` hold it: extend them.
- **Computers**: neither a desktop nor a terminal runs as root without a launcher (`NOT_AS_ROOT`), and both go through `requireComputerDriver`, never a role check alone. AI account folders are secrets in `command-policy.ts`; a Claude sign-in's token goes on a file descriptor, never in an env (ADR 0059). Vault logins are checked at every use (ADR 0144). The desktop's main window loads the site: give it no new app command (`capabilities/main.json`).
- **HTTP**: every `/api/*` body is capped before a route reads it (`apps/server/src/http/body-limit.ts`: 8 MiB; a route that takes more gets a line there, one in `OWN_LIMIT` counts its own bytes). A connector's request headers go through `checkRequestHeaders` and `secretHeaders` (ADR 0186).

## One way to do it

- An event reaches an agent's conversation only through `deliverNotice` (`packages/engine/src/delivery.ts`).
- Anything that lists a message reads it through `readableBody` (`message-preview.ts`), never `body`, which holds a voice message's transcript.
- Files and skills check storage before writing a blob (`assertStorageRoom`). Outside collaborators never count as members, in limits or billing (`memberCount`).
- "Who has access" is `AccessDialog` (`packages/ui`) on web and desktop, `AccessList` on the phone: reuse them.
- Every UI change follows `.claude/skills/ui-polish`, with the break-ui skill on worst-case data and Impeccable's audit (report only) if installed.

## The map: read it before you change a feature

`docs/map/` says where every piece lives, which ADR decided it and what it must keep, one long line per feature. Search it by file name, symbol or ADR instead of reading a whole file. Where it and the code disagree, the code is right: fix the line.

    grep -rn "wake_wanted\|machine-wake" docs/map

Do it before you change the server, the engine, a package or an app's feature. When you add, move or remove a piece, change its line in the same commit; a new feature gets a line in its file. After a merge from upstream, `bun scripts/port-map.ts` brings its map edits here.

| File in `docs/map/` | What it covers |
| --- | --- |
| `server.md` | boot, HTTP app and `/api/app`, sign-in, WebSocket, workers and outbox, freeze watch, DB schema, adapters, usage report, product analytics, hot path, registered hosts, test helpers |
| `operator.md` | operator API (events, review, reveal, replies, standing, provisioning), billing holds and limits, referrals, connector and work analytics, session screening, daily stall report |
| `people.md` | several accounts, invitations, outside collaborators, accent, deleting a workspace or account, roles, agent rights, who sees what, presence, start page |
| `agents.md` | message to run to ending, delivery, `ask_agent`/`tell_agent`, right hand, message origin, first agents and onboarding, tools, approvals, router, confidential results, task manager, team actions, audit log, search and memory |
| `routines.md` | what a routine may do, its scripts ("habit"), routines on connecting an app, webhooks |
| `ai-accounts.md` | credentials and crypto, model catalog, coding plans, plan usage, usage views, AI accounts on computers |
| `connectors.md` | GitHub App, git hosts, integration apps, databases, Vault, mailboxes, plugins |
| `computers.md` | runner and protocol, agent browser, desktop use, desktops and terminals, a person's own apps, the screen on web and phone |
| `files.md` | live blocks and polls, file conversations, documents, pictures, comments, dashboards and widgets, canvas screens |
| `messages.md` | inbox, notifications, sounds, Dynamic Island, browser push, GIFs and stickers, voice messages, emails |
| `apps.md` | phone app and its push, iPhone Duo, Apple Watch, installable web app, desktop window, logos, portraits, agents' pictures, frontend rules, a brand of one's own |
