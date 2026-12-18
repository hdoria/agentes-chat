import {
  ACCENT_ATTR,
  type AccentTokens,
  accentPalette,
  accentSky,
  BUILT_IN_THEMES,
  type ColorTheme,
  DEFAULT_THEME,
  type IconSet,
  isAccentHex,
  ownColors,
  parseTheme,
  setIconSet,
  switchTheme,
  switchThemeColors,
  themeScheme,
  themeStylesheet,
  tokenColor,
} from "@agenteschat/ui";
import { setSkyColors } from "@agenteschat/ui/agent/engine";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import { STORAGE_KEYS, storage } from "./storage";

export type ThemePreference = "light" | "dark" | "system";
/** The faces the app reads in (`typefaces.css`): its own (Source Sans 3), or Inter's set. */
export type Typeface = "own" | "inter";

interface ThemeContextValue {
  preference: ThemePreference;
  /** The mode showing: the person's choice, or the picked theme's own when it draws one mode only (`appearance`). */
  resolved: "light" | "dark";
  /** The mode the person's choice gives, before any theme of one mode: what the other themes would show. */
  chosen: "light" | "dark";
  setPreference: (value: ThemePreference) => void;
  /** The theme whose colors lie over the design system's (`@agenteschat/tokens/theme`). */
  colors: ColorTheme;
  /** The themes the app ships, then the ones this browser added. */
  themes: readonly ColorTheme[];
  pickColors: (id: string) => void;
  /** Adds a theme, or replaces the one with its id, and picks it. */
  addColors: (theme: ColorTheme) => void;
  removeColors: (id: string) => void;
  typeface: Typeface;
  setTypeface: (value: Typeface) => void;
  iconSet: IconSet;
  setIcons: (value: IconSet) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);
const media = () =>
  typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

function readPreference(): ThemePreference {
  const saved = storage.get(STORAGE_KEYS.theme);
  return saved === "light" || saved === "dark" ? saved : "system";
}

function readMyThemes(): ColorTheme[] {
  try {
    const list: unknown = JSON.parse(storage.get(STORAGE_KEYS.myThemes) ?? "[]");
    if (!Array.isArray(list)) return [];
    return list.flatMap((file) => {
      const parsed = parseTheme(file);
      return parsed.ok ? [parsed.theme] : [];
    });
  } catch {
    return [];
  }
}

const saveMyThemes = (themes: ColorTheme[]) =>
  storage.set(STORAGE_KEYS.myThemes, JSON.stringify(themes.map((t) => ({ version: 1, ...t }))));

/**
 * The agent color a theme gives the agents' engine (`sky`) when the workspace has no accent: its light mode's, or its
 * one mode's.
 */
let themeAgent: string | null = null;
/** The brand's color (ADR 0316), under every workspace's own: set once at boot by `setBrandAccent`. */
let brandAccent: string | null = null;

/** The engine's `sky` and <html>'s `data-accent` for an accent, or the theme's agent color, the brand's, or the default. */
function paintSky(color: string | null) {
  const sky = color ?? themeAgent ?? brandAccent;
  setSkyColors(sky ? accentSky(sky) : null);
  const root = document.documentElement;
  if (color) root.setAttribute(ACCENT_ATTR, color);
  else root.removeAttribute(ACCENT_ATTR);
}

/** Lays the theme's colors over the tokens and keeps them for index.html's boot script, so the next load opens in them. */
function paintColors(theme: ColorTheme) {
  const css = themeStylesheet(theme);
  const boot = css && `${css}\nhtml:root { background: var(--side); }`;
  const agent = ownColors(theme, theme.appearance ?? "light").agent;
  themeAgent = agent && isAccentHex(agent) ? agent.toLowerCase() : null;
  if (!document.documentElement.hasAttribute(ACCENT_ATTR)) paintSky(null);
  switchThemeColors(theme.id, boot);
  if (boot) storage.set(STORAGE_KEYS.themeCss, boot);
  else storage.remove(STORAGE_KEYS.themeCss);
  if (theme.appearance) storage.set(STORAGE_KEYS.themeAppearance, theme.appearance);
  else storage.remove(STORAGE_KEYS.themeAppearance);
}

/**
 * Light/dark via `data-theme` on <html> (tokens.css), following the system unless the person picks one, and the
 * colors of a theme laid over both (`themeStylesheet`), the design system's own until one is picked. A theme of one
 * mode (`appearance`) shows that mode while picked; the person's choice comes back with the next theme. Both are this
 * browser's.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(readPreference);
  const [mine, setMine] = useState<ColorTheme[]>(readMyThemes);
  const [colorsId, setColorsId] = useState(() => storage.get(STORAGE_KEYS.themeId) ?? DEFAULT_THEME.id);
  const [systemDark, setSystemDark] = useState(() => media()?.matches ?? false);
  // What index.html's boot script laid on <html> from the saved choice; the app's own unless one was picked.
  const [typeface, setTypefaceState] = useState<Typeface>(() =>
    document.documentElement.dataset.typeface === "inter" ? "inter" : "own",
  );
  const [iconSet, setIconState] = useState<IconSet>(() =>
    document.documentElement.dataset.icons === "phosphor" ? "phosphor" : "own",
  );
  useLayoutEffect(() => {
    if (typeface === "inter") document.documentElement.dataset.typeface = "inter";
    else delete document.documentElement.dataset.typeface;
  }, [typeface]);
  useLayoutEffect(() => setIconSet(iconSet), [iconSet]);
  const setTypeface = useCallback((value: Typeface) => {
    setTypefaceState(value);
    if (value === "own") storage.remove(STORAGE_KEYS.typeface);
    else storage.set(STORAGE_KEYS.typeface, value);
  }, []);
  const setIcons = useCallback((value: IconSet) => {
    setIconState(value);
    if (value === "own") storage.remove(STORAGE_KEYS.iconSet);
    else storage.set(STORAGE_KEYS.iconSet, value);
  }, []);

  useEffect(() => {
    const query = media();
    if (!query) return;
    const onChange = () => setSystemDark(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  const themes = useMemo(() => [...BUILT_IN_THEMES, ...mine], [mine]);
  const colors = themes.find((t) => t.id === colorsId) ?? DEFAULT_THEME;
  const chosen = preference === "system" ? (systemDark ? "dark" : "light") : preference;
  const resolved = themeScheme(colors, chosen);
  useEffect(() => {
    switchTheme(resolved);
  }, [resolved]);

  const setPreference = useCallback((value: ThemePreference) => {
    setPreferenceState(value);
    if (value === "system") storage.remove(STORAGE_KEYS.theme);
    else storage.set(STORAGE_KEYS.theme, value);
  }, []);

  useLayoutEffect(() => paintColors(colors), [colors]);
  // The browser's bar and an installed app's title bar: the sidebar's color, as painted now.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the mode and the theme repaint the sidebar it reads
  useEffect(() => {
    const side = tokenColor(document.documentElement, "--side", "");
    if (!side) return;
    for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.setAttribute("content", side);
  }, [resolved, colors]);

  const pickColors = useCallback((id: string) => {
    setColorsId(id);
    if (id === DEFAULT_THEME.id) storage.remove(STORAGE_KEYS.themeId);
    else storage.set(STORAGE_KEYS.themeId, id);
  }, []);
  const addColors = useCallback(
    (theme: ColorTheme) => {
      setMine((list) => {
        const next = [...list.filter((t) => t.id !== theme.id), theme];
        saveMyThemes(next);
        return next;
      });
      pickColors(theme.id);
    },
    [pickColors],
  );
  const removeColors = useCallback(
    (id: string) => {
      setMine((list) => {
        const next = list.filter((t) => t.id !== id);
        saveMyThemes(next);
        return next;
      });
      if (colorsId === id) pickColors(DEFAULT_THEME.id);
    },
    [colorsId, pickColors],
  );

  const value = useMemo(
    () => ({
      preference,
      resolved,
      chosen,
      setPreference,
      colors,
      themes,
      pickColors,
      addColors,
      removeColors,
      typeface,
      setTypeface,
      iconSet,
      setIcons,
    }),
    [
      preference,
      resolved,
      chosen,
      setPreference,
      colors,
      themes,
      pickColors,
      addColors,
      removeColors,
      typeface,
      setTypeface,
      iconSet,
      setIcons,
    ],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const value = useContext(ThemeContext);
  if (!value) throw new Error("useTheme must be used inside ThemeProvider");
  return value;
}

/** The CSS custom properties a workspace's accent sets (tokens.css's agent family). */
export const ACCENT_VARS: Record<keyof AccentTokens, string> = {
  agent: "--agent",
  agent2: "--agent2",
  agentSoft: "--agent-soft",
  onAgent: "--on-agent",
};

/**
 * Makes `color` the accent of every page whose workspace has none of its own: a stylesheet for both themes, which a
 * workspace's accent (painted inline on <html> by `useWorkspaceAccent`) covers and uncovers, and the engine's `sky`.
 */
export function setBrandAccent(color: string | null) {
  brandAccent = color;
  document.getElementById(BRAND_ACCENT_STYLE)?.remove();
  if (!color) return;
  const palette = accentPalette(color);
  const rules = (["light", "dark"] as const).map((theme) => {
    const vars = Object.entries(ACCENT_VARS).map(
      ([key, name]) => `${name}: ${palette[theme][key as keyof AccentTokens]};`,
    );
    return `[data-theme="${theme}"] { ${vars.join(" ")} }`;
  });
  const style = document.createElement("style");
  style.id = BRAND_ACCENT_STYLE;
  style.textContent = rules.join("\n");
  document.head.append(style);
  if (!document.documentElement.hasAttribute(ACCENT_ATTR)) paintSky(null);
}
const BRAND_ACCENT_STYLE = "brand-accent";

/**
 * Paints the workspace's accent (ADR 0193) for the current theme, on <html> so dialogs and menus portaled out of the
 * shell carry it too, and makes it the engine's `sky`, the color of every agent with none of its own and of the sky
 * art. Called by the workspace shell, and by the pages before sign-in with a registered host's accent (ADR 0194), never
 * both at once: leaving either takes the colors away, and no accent sets nothing, so the theme's agent color, the
 * brand's (`setBrandAccent`) or the design system's own blue shows.
 */
export function useWorkspaceAccent(accent: string | null | undefined) {
  const { resolved } = useTheme();
  const color = isAccentHex(accent) ? accent.toLowerCase() : null;
  // Before the shell's children render (its effects run after theirs): faces and mentions drawn in this render
  // already take it. Idempotent; the effect below keeps it and takes it away.
  if (typeof document !== "undefined" && document.documentElement.getAttribute(ACCENT_ATTR) !== color) paintSky(color);
  useLayoutEffect(() => {
    paintSky(color);
    return () => paintSky(null);
  }, [color]);
  useLayoutEffect(() => {
    if (!color) return;
    const style = document.documentElement.style;
    const tokens = accentPalette(color)[resolved];
    for (const [key, name] of Object.entries(ACCENT_VARS)) style.setProperty(name, tokens[key as keyof AccentTokens]);
    return () => {
      for (const name of Object.values(ACCENT_VARS)) style.removeProperty(name);
    };
  }, [color, resolved]);
}
