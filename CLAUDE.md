# agentes.chat

@AGENTS.md

Keep this file and `AGENTS.md` under 12 KiB together (`bun run check:boundaries`).

Use **agentes.chat** in code and docs and `@agenteschat/*` for packages. See `AGENTS.md` for the stack, plus TanStack, Bun WebSocket and Better Auth (ADR 0011). Only `packages/setup` is MIT. No `ee/` (ADR 0002). Free self-hosting (`SELF_HOSTING.md`, Docker Compose) and Cloud use the same image with different env vars.

## Concepts

- Organization (multi-tenant): everything has an `org_id`. The organization's context goes into every agent's prompt.
- Agent: role, instructions, model, credential, connectors and scopes, budget, responsible person.
- Provider credentials live at the organization level, encrypted; an agent points at one (or at the platform key).
- Router: a cheap, fixed model decides who answers (0 to 2 agents). It never grants permissions.
- Connectors in two layers: the organization connects an MCP server once; each agent gets a subset of its scopes.
- Sensitive actions (merge, deploy, rollback) need human approval in chat unless the agent uses "Nunca perguntar" or the person chose "Aprovar sempre" for that action (ADR 0173).

## Non-negotiables

- PostgreSQL is the only required dependency (no Redis/BullMQ in core). Jobs = Postgres outbox, in-process workers (ADR 0005). Any other external service is optional, switched on by an env var behind an interface or module (swappable adapters).
- `apps/` and `packages/` never import `ee/` or any cloud package (`bun run check:boundaries`). Contributions merged before the contributor license agreement (`CLA.md`, ADR 0180) are held only under the AGPL, so anything in the server process must still be AGPL: Cloud-only behavior is public code switched on by env vars (through `AgentesModule` and adapters) or a separate service over the network, never a private in-process module (ADR 0002 §5). The server knows no plan, price or currency (ADR 0079).
- Every tenant-owned table has `org_id` (a test enforces it).
- Never expose keys to a client: every model and MCP call goes through the backend.
- Model calls go only through the Model Gateway (`packages/engine/src/gateway.ts`): budget checked before the call, tokens and cost recorded with `org_id` and `agent_id`. Provider keys are encrypted per org (envelope encryption) and never returned to clients (ADR 0007).
- Env vars only in `packages/config/src/schema.ts`, then `bun run docs:env` (regenerates `.env.example`).
- Committed migrations are immutable: any change goes in a new migration (`bun run db:generate <name>`). Import Drizzle operators from `@agenteschat/db`, never `drizzle-orm`.
- Real credentials go only in `.env`. Local development uses its own `DATABASE_URL`, never a production one. Tests use the fake model provider (`@agenteschat/providers/testing`), never a real one.
- Public comments must cite an ADR or give the reason. Omit internal names, planning ids and prototype screens.

## Security rules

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

## Feature map

Before editing, search `docs/map/` by file, symbol or ADR, e.g. `grep -rn machine-wake docs/map`. Update the feature's line in the same commit. Add a line for a new feature. If a line disagrees with the code, correct it. During an upstream merge, keep this file and run `bun scripts/port-map.ts upstream/main` before committing. Place any unmatched edits by hand.

| File in `docs/map/` | What it covers |
| --- | --- |
| `server.md` | boot, HTTP app and `/api/app`, sign-in, WebSocket, workers and outbox, freeze watch, DB schema, adapters, usage report, product analytics, hot path, registered hosts, test helpers |
| `operator.md` | operator API (events, review, reveal, replies, standing, provisioning), billing holds and limits, referrals, connector and work analytics, session screening, daily stall report |
| `people.md` | several accounts, invitations, outside collaborators, accent, deleting a workspace or account, roles, agent rights, who sees what, presence, start page |
| `agents.md` | message to run to ending, delivery, `ask_agent`/`tell_agent`, right hand, message origin, first agents and onboarding, tools, approvals, router, confidential results, task manager, team actions, audit log, search and memory |
| `routines.md` | authority, scripts ("habit"), model, app connection, webhooks |
| `ai-accounts.md` | credentials and crypto, model catalog, adding AI, coding plans, plan usage, usage views, AI accounts on computers |
| `connectors.md` | GitHub App, git hosts, integration apps, databases, Vault, mailboxes, plugins |
| `computers.md` | runner and protocol, agent browser, coding apps, desktops and terminals, a person's own apps, the screen on web and phone |
| `files.md` | live blocks and polls, file conversations, multipart uploads, documents, pictures, comments, dashboards and widgets, canvas screens |
| `messages.md` | inbox, notifications, sounds, Dynamic Island, browser push, GIFs and stickers, voice, forwarding, email, agent addresses |
| `apps.md` | phone app and its push, iPhone Duo, Apple Watch, installable web app, desktop window, logos, portraits, agents' pictures, frontend rules, a brand of one's own |
