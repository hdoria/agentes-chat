import { defaultStringifySearch, type ParsedLocation } from "@tanstack/react-router";
import { isSettingsSection, type SettingsSection, settingsSearch } from "./settings-sections";

// Settings open over the page the person is on (`?settings=<section>`): the workspace's shell draws them as a dialog
// and its page stays under it. Their old addresses (`/settings`, `/settings/<section>`) open them so (the settings
// routes), and closing them leaves that page as it was.

/** The address's mark of Settings over the page: the section they show. */
export const SETTINGS_PARAM = "settings";

/** What Settings read from the address besides their section (`settingsSearch`): it comes and goes with them. */
const SETTINGS_KEYS: readonly string[] = Object.keys(settingsSearch({}));

/** The section Settings show over the page, or null when they are closed. */
export function settingsOpen(search: Record<string, unknown>): SettingsSection | null {
  const section = search[SETTINGS_PARAM];
  return isSettingsSection(section) ? section : null;
}

/** The page's own address, without Settings and what they read. */
export function withoutSettings(search: Record<string, unknown>): Record<string, unknown> {
  const out = { ...search };
  delete out[SETTINGS_PARAM];
  for (const key of SETTINGS_KEYS) delete out[key];
  return out;
}

/**
 * The page's address with Settings over it at `section`, and what that section reads (`params`, the settings
 * routes' search). A page's own param of the same name gives way to Settings' while they are open.
 */
export function withSettings(
  search: Record<string, unknown>,
  section: SettingsSection,
  params: Record<string, unknown> = {},
): Record<string, unknown> {
  const own = Object.fromEntries(Object.entries(settingsSearch(params)).filter(([, value]) => value !== undefined));
  return { ...withoutSettings(search), [SETTINGS_PARAM]: section, ...own };
}

const SETTINGS_PATH = /^\/org\/[^/]+\/settings(?:[/_]|$)/;

/** An old settings address (`/settings`, `/settings/<section>`), a page of theirs (a computer's, a role's) too. */
export const isSettingsPath = (pathname: string) => SETTINGS_PATH.test(pathname);

/**
 * Where a settings address opens: the page the router last showed (`from`, its resolved location) with Settings over
 * it. A page of another workspace, a settings page itself (a computer's, a role's) or none (a link opened from
 * outside the app) leaves the workspace's home under them. `params` is the settings address's whole search: what the
 * section reads goes with Settings, anything else on it (a paid return's `paid`, `plan`, `ref`) stays on the address
 * for whoever reads it there. Its `hash` (a part of the section to land on, `#jev`) goes with them too, over the page's.
 */
export function settingsOver(
  orgId: string,
  from: ParsedLocation | undefined,
  section: SettingsSection,
  params: Record<string, unknown>,
  hash = "",
): { href: string; replace: true } {
  const workspace = `/org/${orgId}`;
  // Início itself: the workspace's own address sends an address with a search there anyway (`org.$orgId.index.tsx`),
  // and would drop the hash on the way.
  const home = `${workspace}/home`;
  const under =
    from && (from.pathname === workspace || from.pathname.startsWith(`${workspace}/`)) && !isSettingsPath(from.pathname)
      ? from
      : undefined;
  const others = Object.entries(params).filter(
    ([key, value]) => value !== undefined && key !== SETTINGS_PARAM && !SETTINGS_KEYS.includes(key),
  );
  const search = {
    ...withSettings((under?.search ?? {}) as Record<string, unknown>, section, params),
    ...Object.fromEntries(others),
  };
  const mark = hash || under?.hash;
  return {
    href: `${under?.pathname ?? home}${defaultStringifySearch(search)}${mark ? `#${mark}` : ""}`,
    replace: true,
  };
}
