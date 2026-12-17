import { CLOUD_SERVER } from "@agenteschat/client/lib/server";
import { brandOf } from "@agenteschat/i18n/brand";
import Constants from "expo-constants";

/** Removes trailing slashes: "https://app.agentes.chat/" → "https://app.agentes.chat". */
export const trimBase = (url: string) => url.replace(/\/+$/, "");

const extra = (Constants.expoConfig?.extra ?? {}) as {
  apiUrl?: string;
  variant?: string;
  brand?: { name?: string; shortName?: string };
};

/**
 * The build's server: `extra.apiUrl` from app.config.ts (env `EXPO_PUBLIC_API_URL` at build time). The person
 * can choose another one ("Seu servidor"); read the current one with `serverUrl()` (src/lib/server.ts).
 */
export const API_URL = trimBase(extra.apiUrl ?? process.env.EXPO_PUBLIC_API_URL ?? CLOUD_SERVER);

/** The brand this app is built as (ADR 0316): `extra.brand` from app.config.ts, else agentes.chat's. */
export const APP_BRAND = brandOf(extra.brand?.name, extra.brand?.shortName);

/** "development" | "preview" | "production". */
export const APP_VARIANT = extra.variant ?? "production";

/** The deep-link scheme (app.config.ts `scheme`). */
export const SCHEME = "agenteschat";

/** Prefix for everything the app keeps in SecureStore (keys allow only letters, digits, ".", "-" and "_"). */
export const STORAGE_PREFIX = "agenteschat";
