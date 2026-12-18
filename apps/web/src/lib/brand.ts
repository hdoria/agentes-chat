import { type Brand, brandOf, DEFAULT_BRAND } from "@agenteschat/i18n/brand";
import { type BrandArt, isAccentHex } from "@agenteschat/ui";

/**
 * The brand the server wrote on this page (ADR 0316: `<meta name="agentes-brand">`, `brandPage` in
 * apps/server/src/brand.ts), else agentes.chat's. Read once, before the app's words load.
 */
export function readPageBrand(doc: Document = document): Brand {
  const carried = readMeta(doc);
  return carried
    ? brandOf(
        typeof carried.name === "string" ? carried.name : undefined,
        typeof carried.shortName === "string" ? carried.shortName : undefined,
      )
    : DEFAULT_BRAND;
}

/**
 * The brand's art for the kit's logo (`setBrandArt`), from the files the server said it has: null under
 * agentes.chat's own brand.
 */
export function readPageArt(doc: Document = document): BrandArt | null {
  const carried = readMeta(doc);
  const brand = readPageBrand(doc);
  if (!carried || brand === DEFAULT_BRAND) return null;
  const art = Array.isArray(carried.art) ? carried.art.filter((a): a is string => typeof a === "string") : [];
  return {
    name: brand.name,
    ...(art.includes("logo.svg") ? { logo: "/brand/logo.svg" } : {}),
    ...(art.includes("mark.svg") ? { mark: "/brand/mark.svg" } : {}),
  };
}

/** The brand's color (ADR 0316), "#rrggbb": null under agentes.chat's own brand or when the brand brings none. */
export function readPageAccent(doc: Document = document): string | null {
  const accent = readMeta(doc)?.accent;
  return readPageBrand(doc) !== DEFAULT_BRAND && isAccentHex(accent) ? accent.toLowerCase() : null;
}

function readMeta(doc: Document): { name?: unknown; shortName?: unknown; art?: unknown; accent?: unknown } | null {
  const content = doc.querySelector('meta[name="agentes-brand"]')?.getAttribute("content");
  if (!content) return null;
  try {
    const parsed: unknown = JSON.parse(content);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}
