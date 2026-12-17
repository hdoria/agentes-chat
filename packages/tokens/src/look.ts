/** An agent's look, the allow-list the server keeps too: plain values every platform and `@agenteschat/client` share. */

/** The agent symbol's preset colors (sky is the default identity); a custom "#rrggbb" is allowed too. */
export const AGENT_COLORS = ["sky", "indigo", "violet", "rose", "amber", "green", "teal", "graphite"] as const;
export type AgentColor = (typeof AGENT_COLORS)[number] | `#${string}`;

/** Mirrors `isHexColor` in packages/ui/src/agent/engine.js, which imports nothing so plain pages can load it. */
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export const AGENT_EYES = ["round", "dots", "wide", "happy", "sleepy"] as const;
export type AgentEyes = (typeof AGENT_EYES)[number];

/** Pixel accessories drawn by the agent engine (`ACCESSORIES` in `@agenteschat/ui`'s agent engine; same list, "none" first). */
export const AGENT_ACCESSORIES = [
  "none",
  "hat",
  "cap",
  "headphones",
  "bow",
  "crown",
  "antenna",
  "headset",
  "beanie",
  "party",
  "flower",
  "scarf",
] as const;
export type AgentAccessory = (typeof AGENT_ACCESSORIES)[number];

export interface AgentAppearance {
  color?: AgentColor;
  eyes?: AgentEyes;
  accessory?: AgentAccessory;
}

const pick = <T extends string>(list: readonly T[], v: unknown): T | undefined =>
  typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : undefined;

/** Only known values (the backend's allow-list); anything else falls back to the default look. */
export function normalizeAppearance(raw: unknown): AgentAppearance {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    color:
      pick(AGENT_COLORS, o.color) ??
      (typeof o.color === "string" && HEX_COLOR.test(o.color) ? (o.color.toLowerCase() as AgentColor) : undefined),
    eyes: pick(AGENT_EYES, o.eyes),
    accessory: pick(AGENT_ACCESSORIES, o.accessory),
  };
}

/**
 * An agent's picture (ADR 0314): a generated or uploaded image shown in place of its symbol, kept beside its look in
 * `appearance.picture` as the address of its large file, `/api/app/agent-pictures/{orgId}/{agentId}/{file}`. Its small
 * file is the same name with `.sm` before the extension.
 */
export const AGENT_PICTURE_PATH = /^\/api\/app\/agent-pictures\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f]{16}\.(png|jpg)$/;

/** The sides the server draws a picture at, in pixels: `large` for the big faces, `small` for the rest. */
export const AGENT_PICTURE_SIDES = { large: 384, small: 128 } as const;

/** The picture's address in a stored look, when it has one the server made; undefined for anything else. */
export function agentPictureOf(raw: unknown): string | undefined {
  const picture = raw && typeof raw === "object" ? (raw as Record<string, unknown>).picture : undefined;
  return typeof picture === "string" && AGENT_PICTURE_PATH.test(picture) ? picture : undefined;
}

/** The file to load for a face `px` CSS pixels wide: the small one up to 56 (a profile card's face), else the large. */
export const agentPictureAt = (picture: string, px: number) =>
  px > 56 ? picture : picture.replace(/\.(png|jpg)$/, ".sm.$1");
