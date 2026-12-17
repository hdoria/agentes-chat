import { type Brand, brandOf, DEFAULT_BRAND } from "@agenteschat/i18n/brand";

/**
 * The brand the server wrote on this page (ADR 0316: `<meta name="agentes-brand">`, `brandPage` in
 * apps/server/src/brand.ts), else agentes.chat's. Read once, before the app's words load.
 */
export function readPageBrand(doc: Document = document): Brand {
  const content = doc.querySelector('meta[name="agentes-brand"]')?.getAttribute("content");
  if (!content) return DEFAULT_BRAND;
  try {
    const brand = JSON.parse(content) as { name?: unknown; shortName?: unknown };
    return brandOf(
      typeof brand.name === "string" ? brand.name : undefined,
      typeof brand.shortName === "string" ? brand.shortName : undefined,
    );
  } catch {
    return DEFAULT_BRAND;
  }
}
