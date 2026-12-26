# 0314. An agent's picture: its look, a picture made from a description, or an image of one's own

- Status: Proposed
- Date: 2026-12-14
- Amends: ADR 0085 (who changes an agent's look, addendum of 2026-11-17) and ADR 0197 (image generation)

## Context

Every agent is drawn as the living symbol: its colour, its eyes and what it wears, picked on its settings
(`appearance`). People asked to give an agent a face of their own: a picture of what it does, a logo, a drawing. Other
agent apps offer the same three ways from the agent's face: its preset look, a picture made by an image model from a
few words, and an upload.

What it has to respect here: model calls only through the Model Gateway, with the workspace's key, its cost recorded
and the agent's budget checked first (ADR 0007, ADR 0197); nothing a person uploads kept as it came (a photo's
metadata carries places and names); the same people who change the agent's look change its picture; and every app
draws the agent where it appears (the web, the phone, the desktop app's web view), most of them from the agent list
they already read.

## Decision

1. **Where it lives.** The picture rides on the agent's look: `appearance.picture`, the address of its large file,
   `/api/app/agent-pictures/{orgId}/{agentId}/{hash}.png`, its small file the same name with `.sm` before the
   extension (`AGENT_PICTURE_PATH`, `agentPictureOf`, `agentPictureAt` in `packages/tokens/src/look.ts`). Every app
   already reads `appearance` from the agent list, so the picture shows wherever the agent does with no new read. The
   column stays the same `jsonb`: no migration. Its colour, eyes and accessory stay beside it and show where the
   picture can't load.
2. **Who.** Its owner or who manages it (`ownsOrManagesAgent`), the check that guards its look, on every route: set,
   take away, make one, ask which model would make it. Anyone else in the workspace gets 403, someone outside 404.
3. **Setting one** (`PUT …/agents/{agentId}/picture`, `setAgentPicture` in `packages/engine/src/agent-picture.ts`):
   JPEG or PNG, by its bytes and the type it claims, up to 2 MB and 4096 pixels a side (`AGENT_PICTURE_LIMITS`).
   The server draws it again, cropped to the middle square, at the two sizes the apps draw (`AGENT_PICTURE_SIDES`:
   384 for the big faces, 128 for the rest) as new PNGs through the SVG rasterizer the server already loads (ADR 0220
   §5). Nothing of the file sent is stored: its metadata, its other chunks, its size. A file that draws as nothing is
   refused. Stored in the platform bucket under `agent-pictures/{orgId}/{agentId}/`, named by its content hash; the
   files of an earlier picture are removed. Audited (`agent.picture_changed`). 20 changes an hour per agent.
4. **Serving it** (`GET /api/app/agent-pictures/{orgId}/{agentId}/{file}`): for the workspace's members, only while it
   is the agent's picture now, cached for good (a new picture is a new address); an old address answers 404, so the
   apps draw the symbol.
5. **Making one** (`POST …/agents/{agentId}/picture/generate`): the person's description (up to 600 characters) is
   the subject of a fixed prompt that keeps it an avatar (one subject, centred, no text). One square picture of about
   a thousand pixels through the Model Gateway's `generateImages`, with the agent and the person: the workspace's
   standing, the person's limit and the agent's budget are checked first, and the cost is recorded as usage kind
   `image` against both, as every picture (ADR 0197). Nothing is saved: the picture comes back drawn at the size it
   will be kept at, the person looks at it and keeps it with "Use this picture", which sets it as an upload. 30 made
   an hour per person.
6. **Which model** (`AGENT_PICTURE_MODELS`, `GET …/agents/{agentId}/picture/model`). Not the workspace's first image
   model, which for OpenAI is its dearest: per provider, its established model at a low, fixed price for one square
   picture. Gemini's Nano Banana 2.1 ($0.034), else OpenAI's GPT Image 2.5 Flare ($0.24 at worst; GPT
   Image 1 Mini, the first choice, was retired by OpenAI on 2026-12-01), else Gemini 2.5 Flash Image through OpenRouter ($0.06 at worst); a workspace with none of those uses its own endpoint's image model.
   The tab names the model. Without a key for an image AI the tab says so, with "Add a key" to Settings › AI and usage
   for who may add keys, and asks the others to ask an admin. Keys are the gateway's: the workspace's own, or the
   server's where its operator offers one (ADR 0197).
7. **A new look drops it.** Saving a look (`PATCH …/agents/{agentId}` with `appearance`, or the default) takes the
   picture away and its files with it: who picks a symbol wants to see it. "Use the symbol" takes it away and keeps
   the look.
8. **The web.** The agent's face on its page and in its settings, for who may change it, is a button that opens a
   popover with Upload and Generate (`AgentPicturePopover`, `apps/web/src/components/AgentPicture.tsx`). Upload accepts
   drag, drop, paste or pick. Both show a preview before sending a square 512 pixel PNG. Only confirming a new picture
   clears a pending look edit. The symbol's colour, eyes, accessory and reset share the Settings draft and save bar.
   Outside Settings the popover links to that editor. The kit's `Avatar` draws `picture` in its tile's shape at
   every size, the small file up to 56 pixels, with the agent's aura and badge, and the symbol while it can't load.
   `AgentAvatar` takes it from the agent's look; a look being edited on the page shows the symbol until it is saved.
9. **The phone** draws the picture wherever it draws the agent (`AgentPictureFace` in `apps/mobile/src/agent`, from
   `agentLook`), loaded with the session as a person's photo, the symbol while it can't load and in an empty frame
   (away on a routine). Changing the picture is on the web for now: the phone's look editor is unchanged, and saving a
   new look there drops the picture as on the web.
10. **A server without the rasterizer** (resvg didn't load, which it logs at start) keeps the image it was sent, its
    metadata stripped, as both sizes: the apps send a square of 512 already.

## Consequences

- Every place that draws an agent shows its picture with no change of its own, on the web and the phone. A place that
  builds a look of its own (a draft, a proposal's card) shows the symbol, as it should.
- One more kind of file in the platform bucket, small (two PNGs per agent) and removed with the next change.
- Each picture made is a paid call, counted like the canvas's pictures; the budget and the hourly limit bound it.
- An API client that writes `appearance` with a picture address has it ignored: only the picture routes set it.

## Alternatives

- **A column of its own** (`agents.picture`): every read and every app would have to carry it; the look is where the
  apps already look.
- **Keeping the upload as sent, resized by the apps**: a client that skips the resize, or the API, would store a
  camera's metadata and a 4096 pixel file. The server draws every picture again.
- **The workspace's first image model** (the canvas's default): for an OpenAI workspace that is GPT Image 2, up to
  $0.24 a picture, for a face drawn at 36 pixels.
- **A procedural face chosen by a model** (as OpenBot does: a seed and a hue, never an image): it adds nothing to the
  look's own rows. OpenBot's code is under PolyForm Noncommercial, so none of it is used here; the ideas taken are the
  symbol as the fallback for any picture that can't load and an address that changes with the picture.
