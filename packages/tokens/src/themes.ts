/**
 * The themes the apps ship (`theme.ts`), each a pair: a light mode and a dark one. Each names its seeds (the page,
 * the words, the agent color) and the few roles where a derived step would read wrong; the rest follows the seeds.
 * Their ids are reserved: a theme of one's own can't take them.
 */
import type { Theme } from "./theme";

/** The design system as it is: no colors of its own. */
export const DEFAULT_THEME: Theme = { id: "default", name: "Default" };

export const BUILT_IN_THEMES: readonly Theme[] = [
  DEFAULT_THEME,
  {
    id: "graphite",
    name: "Graphite",
    light: { bg: "#f7f7f6", ink: "#18181a", agent: "#4a4f5c" },
    dark: { bg: "#111113", ink: "#ececee", agent: "#a9afbd" },
  },
  {
    id: "ocean",
    name: "Ocean",
    light: { bg: "#f5f9fb", ink: "#0d1d26", agent: "#0b6e8a" },
    dark: { bg: "#0a141a", ink: "#e3eef3", agent: "#4cc3e6" },
  },
  {
    id: "forest",
    name: "Forest",
    light: { bg: "#f6f8f3", ink: "#17211a", agent: "#2c7a4b" },
    dark: { bg: "#0e1510", ink: "#e4ece5", agent: "#62c98e" },
  },
  {
    id: "ember",
    name: "Ember",
    light: { bg: "#fbf8f5", ink: "#24190f", agent: "#c0420e" },
    dark: { bg: "#15100c", ink: "#f2e8e1", agent: "#f8915a" },
  },
  {
    id: "paper",
    name: "Paper",
    light: { bg: "#f4eee2", ink: "#2b251d", agent: "#8a5524", raised: "#fbf7ef" },
    dark: { bg: "#1b1813", ink: "#ece3d4", agent: "#d9a366" },
  },
  {
    id: "indigo",
    name: "Indigo",
    light: { bg: "#f7f7fc", ink: "#161629", agent: "#5450d6" },
    dark: { bg: "#0e0e19", ink: "#e7e7f4", agent: "#9895f7" },
  },
];

export const RESERVED_THEME_IDS = new Set(BUILT_IN_THEMES.map((t) => t.id));
