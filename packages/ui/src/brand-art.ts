/**
 * The art of a brand of one's own (ADR 0316), where the kit draws the product's mark and logo. Set once, before the
 * first render, by the app that knows its brand (the web app from what its server wrote on the page). Under a brand the
 * kit never draws agentes.chat's agent mark: its own art, or its name's initial.
 */
export interface BrandArt {
  /** The brand's name, the logo's accessible name and the initial drawn when it brings no mark. */
  name: string;
  /** The address of its full logo (mark and name), when it has one. */
  logo?: string;
  /** The address of its mark alone, when it has one. */
  mark?: string;
}

let art: BrandArt | null = null;

export const brandArt = (): BrandArt | null => art;

export function setBrandArt(next: BrandArt | null) {
  art = next;
}
