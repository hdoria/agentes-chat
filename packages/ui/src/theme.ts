export type Theme = "light" | "dark";

/** On <html> while the theme changes: tokens.css turns every transition off under it. */
export const THEME_SWITCHING_ATTR = "data-theme-switching";

/**
 * Sets `data-theme` on <html> in one frame. Every control eases its color, background and shadow on hover at its own
 * speed, so a theme change under live transitions left buttons and rows fading for ~180 ms while the page around them
 * had already flipped. Transitions are held off for the two frames the new tokens take to paint.
 */
export function switchTheme(theme: Theme, root: HTMLElement = document.documentElement) {
  if (root.dataset.theme === theme) return;
  holdTransitions(root);
  root.dataset.theme = theme;
}

function holdTransitions(root: HTMLElement) {
  root.setAttribute(THEME_SWITCHING_ATTR, "");
  const release = () => root.removeAttribute(THEME_SWITCHING_ATTR);
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => requestAnimationFrame(release));
  else setTimeout(release, 0);
}

/** On <html>: the id of the theme whose colors lie over the tokens (`@agenteschat/tokens/theme`), absent for none. */
export const THEME_ID_ATTR = "data-theme-id";
/** The <style> that holds the theme's colors (`themeStylesheet`). */
export const THEME_STYLE_ID = "ac-theme";

/**
 * Lays a theme's stylesheet over the tokens, or takes it away with "", in one frame and with transitions held off as
 * `switchTheme` does, and marks <html> with its id so drawings in script repaint (`PAINT_ATTRS`).
 */
export function switchThemeColors(id: string, css: string, root: HTMLElement = document.documentElement) {
  const doc = root.ownerDocument;
  const sheet = doc.getElementById(THEME_STYLE_ID);
  if ((root.getAttribute(THEME_ID_ATTR) ?? "") === (css ? id : "") && (sheet?.textContent ?? "") === css) return;
  holdTransitions(root);
  if (!css) {
    sheet?.remove();
    root.removeAttribute(THEME_ID_ATTR);
    return;
  }
  const style = sheet ?? doc.head.appendChild(Object.assign(doc.createElement("style"), { id: THEME_STYLE_ID }));
  style.textContent = css;
  root.setAttribute(THEME_ID_ATTR, id);
}

/** On <html> while a workspace's accent is shown (ADR 0193): its hex, so drawings that repaint on a theme switch repaint. */
export const ACCENT_ATTR = "data-accent";
/** What a drawing in script watches on <html> to repaint: the theme and the workspace's accent. */
export const PAINT_ATTRS = ["data-theme", ACCENT_ATTR, THEME_ID_ATTR];

/** Calls `redraw` in the same frame `data-theme`, `data-accent` or `data-theme-id` changes on <html>; returns the cleanup. */
export function onThemeChange(redraw: () => void): () => void {
  if (typeof MutationObserver === "undefined" || typeof document === "undefined") return () => {};
  const watch = new MutationObserver(redraw);
  watch.observe(document.documentElement, { attributes: true, attributeFilter: PAINT_ATTRS });
  return () => watch.disconnect();
}

/**
 * A color token as the browser paints it under `el`, as "#rrggbb": its var()s and color-mix()es worked out, which a
 * canvas or a raw `getPropertyValue` can't do. `fallback` when the token is unset.
 */
export function tokenColor(el: Element, token: string, fallback: string): string {
  const doc = el.ownerDocument;
  const probe = doc.createElement("span");
  probe.style.display = "none";
  probe.style.color = `var(${token}, ${fallback})`;
  el.appendChild(probe);
  const painted: unknown = getComputedStyle(probe).color;
  probe.remove();
  // Where nothing paints (a test's DOM), the token as written, as before.
  return hexOf(painted) ?? (getComputedStyle(el).getPropertyValue(token).trim() || fallback);
}

/** "rgb(r g b)", "rgba(…)" or "color(srgb r g b)" (how a mix computes) as "#rrggbb"; anything else, null. */
export function hexOf(color: unknown): string | null {
  if (typeof color !== "string") return null;
  const byte = (n: number) =>
    Math.round(Math.min(255, Math.max(0, n)))
      .toString(16)
      .padStart(2, "0");
  const srgb = /^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(color);
  if (srgb)
    return `#${srgb
      .slice(1, 4)
      .map((c) => byte(Number(c) * 255))
      .join("")}`;
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(color);
  if (rgb)
    return `#${rgb
      .slice(1, 4)
      .map((c) => byte(Number(c)))
      .join("")}`;
  const hex = /^#[0-9a-f]{6}$/i.exec(color.trim());
  return hex ? hex[0].toLowerCase() : null;
}
