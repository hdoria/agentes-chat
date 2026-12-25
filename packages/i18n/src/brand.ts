/**
 * The product's name as people read it, and a fork's own name in its place (ADR 0316). Strings are written with
 * agentes.chat's name; `applyBrand` puts a brand's in, once, where the strings are loaded.
 */
import type { LocaleStrings } from "./plurals";

export interface Brand {
  /** The product's name: "agentes.chat". */
  name: string;
  /** The name said short, where a string names the app or the program: "agentes". */
  shortName: string;
}

export const DEFAULT_BRAND: Brand = { name: "agentes.chat", shortName: "agentes" };

export const isDefaultBrand = (brand: Brand) =>
  brand.name === DEFAULT_BRAND.name && brand.shortName === DEFAULT_BRAND.shortName;

/**
 * Keys of the shared strings whose bare "agentes" is the product's short name. Only these: in Portuguese and Spanish
 * "agentes" is also the plain word for agents, and technical names (`agentes-runner`, `~/.agentes`, the
 * `agentes_leitura` database user, the MCP server) never change. A test fails on an English string that names the
 * product short under a key on no list.
 */
export const APP_SHORT_NAME_KEYS = [
  "app.name",
  "openOnPhone.qr",
  "openOnPhone.stepApp",
  "notifications.newSignIn.app",
  "agentPage.work.steps.menuOpen",
  "agentPage.access.builtin",
  "routines.event.issue.created",
  "routines.event.issue.updated",
  "aiAccounts.connect.needs.keys",
  "mail.step.2",
  "connect.home",
  "agentComputer.state.outdated",
  "taskManager.program.agentes",
] as const;

/** The same, in the phone app's own strings (`apps/mobile/src/i18n`, `src/features/i18n`); its tests hold them. */
export const PHONE_SHORT_NAME_KEYS = [
  "auth.server.appTooOld",
  "dashboards.widget.screenIos",
  "dashboards.widget.screenAndroid",
] as const;

export const SHORT_NAME_KEYS: readonly string[] = [...APP_SHORT_NAME_KEYS, ...PHONE_SHORT_NAME_KEYS];

/**
 * Keys a brand never touches: the attribution the license asks for on every brand ("Based on agentes.chat by
 * AGENTESCHAT, LLC", "Powered by agentes.chat"), and steps that name the MCP server, whose name stays `agentes`.
 */
export const BRAND_KEPT_KEYS = [
  "settings.about.basedOn",
  "auth.poweredBy",
  "apps.dialog.claudeCode.step2",
  "apps.consent.error.app_desconhecidoHow",
] as const;

// The name where it is the name: not part of an address (app.agentes.chat, agentes.chat/…, someone@agentes.chat) nor
// of a longer word or identifier (agentes_leitura). A full stop after it ends a sentence; one followed by a letter
// continues an address.
export const FULL_NAME = /(?<![\p{L}\p{N}_./@-])agentes\.chat(?![\p{L}\p{N}_/@-]|\.[\p{L}\p{N}])/gu;
export const SHORT_NAME = /(?<![\p{L}\p{N}_./@~-])agentes(?![\p{L}\p{N}_.@/-])/gu;

/** `text` with the product's name in `brand`'s; `short` also replaces the short name. */
export function brandText(text: string, brand: Brand, short = false): string {
  if (isDefaultBrand(brand)) return text;
  const named = text.replace(FULL_NAME, () => brand.name);
  return short ? named.replace(SHORT_NAME, () => brand.shortName) : named;
}

/** Whether the key at `path` (a plural or context form, `key_one`, `key_female`, counts as its key) is in `keys`. */
const listed = (keys: readonly string[], path: string) => keys.some((k) => path === k || path.startsWith(`${k}_`));

/**
 * The string under `key` with `brand`'s name, by the lists: a key in `BRAND_KEPT_KEYS` as written, one in
 * `SHORT_NAME_KEYS` with the short name too. Every reader of keyed strings goes through it.
 */
export function brandKeyed(key: string, text: string, brand: Brand): string {
  if (isDefaultBrand(brand) || listed(BRAND_KEPT_KEYS, key)) return text;
  return brandText(text, brand, listed(SHORT_NAME_KEYS, key));
}

/**
 * A language's strings with `brand`'s name, for the default brand the very same object. Keys in `BRAND_KEPT_KEYS` stay
 * as written; keys in `SHORT_NAME_KEYS` also get the short name.
 */
export function applyBrand<T extends LocaleStrings>(strings: T, brand: Brand): T {
  if (isDefaultBrand(brand)) return strings;
  const walk = (node: LocaleStrings, prefix: string): LocaleStrings =>
    Object.fromEntries(
      Object.entries(node).map(([key, value]) => {
        const path = prefix ? `${prefix}.${key}` : key;
        if (typeof value !== "string") return [key, value && typeof value === "object" ? walk(value, path) : value];
        return [key, brandKeyed(path, value, brand)];
      }),
    );
  return walk(strings, "") as T;
}

/** A brand read from configuration: a missing short name is the name itself. */
export function brandOf(name: string | undefined, shortName?: string | undefined): Brand {
  const trimmed = name?.trim();
  if (!trimmed) return DEFAULT_BRAND;
  return { name: trimmed, shortName: shortName?.trim() || trimmed };
}

/**
 * `value` with `brand`'s name in every string it holds or, for a function, returns: for words written in code, as the
 * emails' and pushes' are, where a sentence is built from what the call is given. The full name only: those words
 * never say the short one.
 */
export function brandDeep<T>(value: T, brand: Brand): T {
  if (isDefaultBrand(brand)) return value;
  const walk = (node: unknown): unknown => {
    if (typeof node === "string") return brandText(node, brand);
    if (typeof node === "function")
      return (...args: unknown[]) => walk((node as (...a: unknown[]) => unknown)(...args));
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === "object" && Object.getPrototypeOf(node) === Object.prototype)
      return Object.fromEntries(Object.entries(node).map(([key, inner]) => [key, walk(inner)]));
    return node;
  };
  return walk(value) as T;
}

let current: Brand = DEFAULT_BRAND;

/**
 * The brand of this process: one server or one page speaks for one brand. The server sets it when it starts, from
 * `BRAND_DIR`; a page from what its server wrote on it.
 */
export const currentBrand = (): Brand => current;

export function setBrand(brand: Brand) {
  current = brand;
}
