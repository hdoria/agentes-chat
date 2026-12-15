/** Color math the themes derive with (`theme.ts`): "#rrggbb" and "#rrggbbaa", mixed in OKLab as CSS's color-mix(). */

/** Red, green, blue (0 to 255) and alpha (0 to 1). */
export type Rgba = readonly [number, number, number, number];

const HEX = /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i;
export const isHex = (value: unknown): value is string => typeof value === "string" && HEX.test(value);

export function parseHex(hex: string): Rgba {
  const n = (i: number) => Number.parseInt(hex.slice(i, i + 2), 16);
  return [n(1), n(3), n(5), hex.length === 9 ? n(7) / 255 : 1];
}

const byte = (c: number) =>
  Math.round(Math.max(0, Math.min(255, c)))
    .toString(16)
    .padStart(2, "0");
export const toHex = ([r, g, b, a]: Rgba) => `#${byte(r)}${byte(g)}${byte(b)}${a < 1 ? byte(a * 255) : ""}`;

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function toOklab([r, g, b]: Rgba): [number, number, number] {
  const [lr, lg, lb] = [r, g, b].map((c) => toLinear(c / 255)) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromOklab([L, a, b]: [number, number, number]): Rgba {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const [r, g, bl] = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((c) => Math.max(0, Math.min(1, toGamma(c))) * 255) as [number, number, number];
  return [r, g, bl, 1];
}

/** `color-mix(in oklab, a, b share%)`, for opaque colors: `share` (0 to 100) of `b`. */
export function mix(a: string, b: string, share: number): string {
  const [x0, x1, x2] = toOklab(parseHex(a));
  const [y0, y1, y2] = toOklab(parseHex(b));
  const p = share / 100;
  const at = (x: number, y: number) => x * (1 - p) + y * p;
  return toHex(fromOklab([at(x0, y0), at(x1, y1), at(x2, y2)]));
}

/** `color-mix(in srgb, color share%, transparent)`: the color at `share` (0 to 100) opacity. */
export const alpha = (color: string, share: number) => {
  const [r, g, b] = parseHex(color);
  return toHex([r, g, b, share / 100]);
};

/** A color as it shows over an opaque page. */
export function over(color: string, page: string): string {
  const [r, g, b, a] = parseHex(color);
  const [pr, pg, pb] = parseHex(page);
  return toHex([r * a + pr * (1 - a), g * a + pg * (1 - a), b * a + pb * (1 - a), 1]);
}
