/**
 * A brand of one's own (ADR 0316): the folder `BRAND_DIR` names, read and checked once when the server starts. With
 * none, the server is agentes.chat and nothing here runs.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type Brand, brandOf, brandText } from "@agenteschat/i18n/brand";
import type { LegalDocument, LegalKind } from "@agenteschat/i18n/legal";
import { type AppLocale, isAppLocale } from "@agenteschat/i18n/locale";
import { z } from "zod";

/**
 * The art a brand may bring, by its file name in `art/`, served at `/brand/<name>`. Any of them may be missing: the
 * page then names what it has, and a brand never shows agentes.chat's own mark or icons (TRADEMARKS.md).
 */
export const BRAND_ART = [
  "logo.svg",
  "mark.svg",
  "favicon.svg",
  "favicon.ico",
  "apple-touch-icon.png",
  "icon-192.png",
  "icon-512.png",
  "icon-maskable-512.png",
  "icon-1024.png",
  "og.png",
  "email-logo.png",
] as const;
export type BrandArt = (typeof BRAND_ART)[number];

export interface BrandKit {
  brand: Brand;
  /** The brand's color, "#rrggbb": every workspace's accent (ADR 0193) until it picks its own. */
  accent: string | null;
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
  accent: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i, 'a color as "#rrggbb"')
    .transform((c) => c.toLowerCase())
    .optional(),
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
  let accent: string | null = null;
  if (!existsSync(brandPath)) problems.push(`${brandPath} is missing`);
  else {
    const raw = readJson(brandPath, problems);
    const parsed = raw === undefined ? null : brandFile.safeParse(raw);
    if (parsed?.success) {
      brand = brandOf(parsed.data.name, parsed.data.shortName);
      accent = parsed.data.accent ?? null;
    } else if (parsed) problems.push(...issues(brandPath, parsed.error));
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
  return { brand, accent, artDir, art, legal };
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

/** What a page carries in its brand meta: the brand and which art it has, for the app to read first. */
export interface PageBrand {
  name: string;
  shortName: string;
  art: BrandArt[];
  accent?: string;
}

const ART_TYPES: Record<string, string> = {
  svg: "image/svg+xml",
  png: "image/png",
  ico: "image/x-icon",
};
/** The content type of an art file, by its extension. */
export const artType = (file: string) => ART_TYPES[file.split(".").pop() ?? ""] ?? "application/octet-stream";

/** The first of `names` the brand has, as its address here. */
const firstArt = (kit: BrandKit, ...names: BrandArt[]) => {
  const name = names.find((n) => kit.art.has(n));
  return name ? `/brand/${name}` : null;
};

/**
 * The app's page with a brand: its name in the `<head>` (title, the home-screen and sharing names, the words shown
 * when the app fails to open), its icons and sharing picture where it brings them, and the brand itself in a meta,
 * first in the head, for the app to read before anything else. The head's addresses and storage keys keep their name.
 * `home`: this server's address, for the sharing picture.
 */
export function brandPage(html: string, kit: BrandKit, home: string): string {
  const { brand } = kit;
  const carried: PageBrand = {
    name: brand.name,
    shortName: brand.shortName,
    art: [...kit.art],
    ...(kit.accent ? { accent: kit.accent } : {}),
  };
  const meta = `<meta name="${BRAND_META}" content="${attribute(JSON.stringify(carried))}" />`;
  const icon = firstArt(kit, "favicon.ico", "favicon.svg", "icon-192.png");
  const touch = firstArt(kit, "apple-touch-icon.png", "icon-512.png", "icon-1024.png");
  const boot = firstArt(kit, "mark.svg", "favicon.svg", "icon-192.png");
  const og = firstArt(kit, "og.png");
  let page = html.replace(/<head>([\s\S]*?)<\/head>/, (_, head: string) => {
    let said = brandText(head, brand);
    if (icon) said = said.replace(/<link rel="icon" [^>]*>/, `<link rel="icon" href="${icon}" />`);
    if (touch)
      said = said.replace(/<link rel="apple-touch-icon" [^>]*>/, `<link rel="apple-touch-icon" href="${touch}" />`);
    // A share card shows the brand's picture, or none: never agentes.chat's.
    said = og
      ? said.replace(/(<meta (?:property="og:image"|name="twitter:image") content=")[^"]*"/g, `$1${home}${og}"`)
      : said.replace(/\s*<meta (?:property="og:image(?::\w+)?"|name="twitter:image") [^>]*>/g, "");
    return `<head>${meta}${said}</head>`;
  });
  // The picture while the app loads.
  page = page.replace(/<div class="boot"([^>]*)><img src="[^"]*"/, (whole, attrs: string) =>
    boot ? `<div class="boot"${attrs}><img src="${boot}"` : whole.replace(/<img src="[^"]*"/, '<img src=""'),
  );
  return page;
}

/** The web app manifest (ADR 0249) with the brand's name and icons, as the browser installs it. */
export function brandManifest(manifest: Record<string, unknown>, kit: BrandKit): Record<string, unknown> {
  const { brand } = kit;
  const said = (value: unknown) => (typeof value === "string" ? brandText(value, brand) : value);
  const icon = (file: BrandArt, sizes: string, purpose: string) =>
    kit.art.has(file) ? [{ src: `/brand/${file}`, sizes, type: "image/png", purpose }] : [];
  const icons = [
    ...icon("icon-192.png", "192x192", "any"),
    ...icon("icon-512.png", "512x512", "any"),
    ...icon("icon-maskable-512.png", "512x512", "maskable"),
    ...icon("icon-1024.png", "1024x1024", "any"),
  ];
  return { ...manifest, name: brand.name, short_name: brand.shortName, description: said(manifest.description), icons };
}

/** A PNG's width and height, from its header; null for anything else. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || signature.some((b, i) => bytes[i] !== b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

/** How tall the email's logo is drawn, as agentes.chat's, and the widest it may be. */
const EMAIL_LOGO_HEIGHT = 36;
const EMAIL_LOGO_MAX_WIDTH = 240;

/**
 * The brand for the emails (`EmailArt.brand`): its name, and its `email-logo.png` drawn 36 high (narrower when wider
 * than 240), linked from `/brand/` or attached. A logo that isn't a PNG leaves the name in words.
 */
export async function brandEmail(kit: BrandKit, home: string) {
  const bytes = kit.art.has("email-logo.png")
    ? new Uint8Array(await readFile(join(kit.artDir, "email-logo.png")))
    : null;
  const size = bytes ? pngSize(bytes) : null;
  if (!bytes || !size) return { name: kit.brand.name, logo: null };
  let height = EMAIL_LOGO_HEIGHT;
  let width = Math.round((size.width * height) / size.height);
  if (width > EMAIL_LOGO_MAX_WIDTH) {
    height = Math.round((EMAIL_LOGO_MAX_WIDTH * size.height) / size.width);
    width = EMAIL_LOGO_MAX_WIDTH;
  }
  return { name: kit.brand.name, logo: { src: `${home}/brand/email-logo.png`, content: bytes, width, height } };
}
