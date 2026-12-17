/**
 * A brand of one's own (ADR 0316): the folder `BRAND_DIR` names, read and checked once when the server starts. With
 * none, the server is agentes.chat and nothing here runs.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { type Brand, brandOf, brandText } from "@agenteschat/i18n/brand";
import type { LegalDocument, LegalKind } from "@agenteschat/i18n/legal";
import { type AppLocale, isAppLocale } from "@agenteschat/i18n/locale";
import { z } from "zod";

/** The art a brand may bring, by its file name in `art/`. Any of them may be missing: agentes.chat's stands in. */
export const BRAND_ART = ["logo.svg", "mark.svg", "icon-1024.png", "favicon.svg", "og.png", "email-logo.png"] as const;
export type BrandArt = (typeof BRAND_ART)[number];

export interface BrandKit {
  brand: Brand;
  /** The folder of the brand's art, and which of `BRAND_ART` it holds. */
  artDir: string;
  art: ReadonlySet<BrandArt>;
  /** The operator's own terms and privacy policy, by language: at least one language of each. */
  legal: Record<LegalKind, Partial<Record<AppLocale, LegalDocument>>>;
}

export class BrandKitError extends Error {
  constructor(problems: string[]) {
    super(`BRAND_DIR is not a usable brand:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "BrandKitError";
  }
}

// Other keys (who runs the server, for the tools that write its legal texts) are kept and not read here.
const brandFile = z.looseObject({
  name: z.string().trim().min(1).max(40),
  shortName: z.string().trim().min(1).max(30).optional(),
});

const legalText = z.string().min(1).max(20_000);
const legalDocument = z.object({
  title: z.string().min(1).max(200),
  summary: z.string().min(1).max(1_000),
  courtesy: z.string().min(1).max(1_000).optional(),
  updated: z.iso.date(),
  sections: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z0-9-]{1,60}$/),
        heading: z.string().min(1).max(200),
        blocks: z.array(z.union([legalText, z.object({ list: z.array(legalText).min(1) })])).min(1),
      }),
    )
    .min(1),
}) satisfies z.ZodType<LegalDocument>;

const LEGAL_FILE = /^(terms|privacy)\.([A-Za-z-]+)\.json$/;

function readJson(path: string, problems: string[]): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    problems.push(`${path}: ${(error as Error).message}`);
    return undefined;
  }
}

const issues = (path: string, error: z.ZodError) =>
  error.issues.map((issue) => `${path}: ${issue.path.join(".") || "(file)"} ${issue.message}`);

/** The brand in `dir`, checked whole: every problem at once, so the folder is fixed in one pass. */
export function loadBrandKit(dir: string): BrandKit {
  const problems: string[] = [];
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new BrandKitError([`${dir} is not a folder`]);

  const brandPath = join(dir, "brand.json");
  let brand: Brand | null = null;
  if (!existsSync(brandPath)) problems.push(`${brandPath} is missing`);
  else {
    const raw = readJson(brandPath, problems);
    const parsed = raw === undefined ? null : brandFile.safeParse(raw);
    if (parsed?.success) brand = brandOf(parsed.data.name, parsed.data.shortName);
    else if (parsed) problems.push(...issues(brandPath, parsed.error));
  }

  const artDir = join(dir, "art");
  const art = new Set<BrandArt>(existsSync(artDir) ? BRAND_ART.filter((name) => existsSync(join(artDir, name))) : []);

  const legal: BrandKit["legal"] = { terms: {}, privacy: {} };
  const legalDir = join(dir, "legal");
  const files = existsSync(legalDir) ? readdirSync(legalDir) : [];
  for (const file of files) {
    const match = LEGAL_FILE.exec(file);
    if (!match) continue;
    const [, kind, code] = match as unknown as [string, LegalKind, string];
    const path = join(legalDir, file);
    if (!isAppLocale(code)) {
      problems.push(`${path}: ${code} is not a language the apps speak`);
      continue;
    }
    const doc = legalDocument.safeParse(readJson(path, problems));
    if (doc.success) legal[kind][code] = doc.data;
    else problems.push(...issues(path, doc.error));
  }
  // agentes.chat's own documents describe AGENTESCHAT, LLC: another brand brings whoever runs the server's.
  for (const kind of ["terms", "privacy"] as const) {
    if (Object.keys(legal[kind]).length === 0) problems.push(`${legalDir} needs ${kind}.<language>.json`);
  }

  if (problems.length > 0 || !brand) throw new BrandKitError(problems);
  return { brand, artDir, art, legal };
}

/**
 * The operator's document of `kind` in `code`, else in English, else in the first language the brand wrote it in.
 * Never agentes.chat's own under another brand.
 */
export function brandLegal(kit: BrandKit, kind: LegalKind, code: AppLocale): LegalDocument {
  const docs = kit.legal[kind];
  const doc = docs[code] ?? docs.en ?? Object.values(docs)[0];
  if (!doc) throw new Error(`brand kit without ${kind}`);
  return doc;
}

/** The meta a page carries its brand in: read by the web app before its words load (`readPageBrand`). */
export const BRAND_META = "agentes-brand";

const attribute = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/**
 * The app's page with `brand`: its name in the `<head>` (title, the home-screen and sharing names, the words shown when
 * the app fails to open) and the brand itself in a meta, first in the head, for the app to read before anything else.
 * The head's addresses and storage keys keep their name.
 */
export function brandPage(html: string, brand: Brand): string {
  const meta = `<meta name="${BRAND_META}" content="${attribute(JSON.stringify(brand))}" />`;
  return html.replace(/<head>([\s\S]*?)<\/head>/, (_, head: string) => `<head>${meta}${brandText(head, brand)}</head>`);
}

/** The web app manifest (ADR 0249) with `brand`'s name, as the browser installs it. */
export function brandManifest(manifest: Record<string, unknown>, brand: Brand): Record<string, unknown> {
  const said = (value: unknown) => (typeof value === "string" ? brandText(value, brand) : value);
  return { ...manifest, name: brand.name, short_name: brand.shortName, description: said(manifest.description) };
}
