/**
 * The themes the apps ship (`theme.ts`), most a pair: a light mode and a dark one; a few draw one mode only
 * (`appearance`). Each names its seeds (the page, the words, the agent color) and the roles its source sets apart;
 * the rest follows the seeds.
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
  // The Dracula palette as the T3 Code theme of that name draws it: purple for what acts, the sidebar a step darker.
  {
    id: "dracula",
    name: "Dracula",
    appearance: "dark",
    dark: {
      bg: "#282a36",
      raised: "#343746",
      "raised-2": "#44475a",
      sunken: "#21222c",
      side: "#21222c",
      "side-hover": "#313341",
      "side-chosen": "#44475a",
      line: "#44475a",
      ink: "#f8f8f2",
      muted: "#c8d0e8",
      agent: "#bd93f9",
      "on-agent": "#282a36",
      warn: "#ffb86c",
      danger: "#ff5555",
      info: "#8be9fd",
      // Code and terminal: draculatheme.com/spec and the official terminal palette (dracula/kitty).
      "code-keyword": "#ff79c6",
      "code-string": "#f1fa8c",
      "code-number": "#bd93f9",
      "code-function": "#50fa7b",
      "term-selection": "#44475a",
      "ansi-black": "#21222c",
      "ansi-red": "#ff5555",
      "ansi-green": "#50fa7b",
      "ansi-yellow": "#f1fa8c",
      "ansi-blue": "#bd93f9",
      "ansi-magenta": "#ff79c6",
      "ansi-cyan": "#8be9fd",
      "ansi-white": "#f8f8f2",
      "ansi-bright-black": "#6272a4",
      "ansi-bright-red": "#ff6e6e",
      "ansi-bright-green": "#69ff94",
      "ansi-bright-yellow": "#ffffa5",
      "ansi-bright-blue": "#d6acff",
      "ansi-bright-magenta": "#ff92df",
      "ansi-bright-cyan": "#a4ffff",
      "ansi-bright-white": "#ffffff",
    },
  },
  // Tokyo Night as T3 Code's Tokyo Codex draws it: lavender words on ink-blue, lines and rows barely apart. Its
  // muted grays are left to derive: the source's own read below 4.5:1.
  {
    id: "tokyo",
    name: "Tokyo",
    appearance: "dark",
    dark: {
      bg: "#1a1b26",
      raised: "#232533",
      "raised-2": "#292c39",
      sunken: "#16161e",
      side: "#1d1d27",
      "side-hover": "#222330",
      "side-chosen": "#2c2f41",
      line: "#2d303c",
      ink: "#a9b1d6",
      agent: "#c0caf5",
      "on-agent": "#1a1b26",
      warn: "#e0af68",
      danger: "#fb414a",
      // Code and terminal: tokyonight's night palette (folke/tokyonight.nvim: its syntax groups and kitty colors).
      "code-keyword": "#9d7cd8",
      "code-string": "#9ece6a",
      "code-number": "#ff9e64",
      "code-function": "#7aa2f7",
      "term-selection": "#282b3b",
      "ansi-black": "#15161e",
      "ansi-red": "#f7768e",
      "ansi-green": "#9ece6a",
      "ansi-yellow": "#e0af68",
      "ansi-blue": "#7aa2f7",
      "ansi-magenta": "#bb9af7",
      "ansi-cyan": "#7dcfff",
      "ansi-white": "#a9b1d6",
      "ansi-bright-black": "#414868",
      "ansi-bright-red": "#ff899d",
      "ansi-bright-green": "#9fe044",
      "ansi-bright-yellow": "#faba4a",
      "ansi-bright-blue": "#8db0ff",
      "ansi-bright-magenta": "#c7a9ff",
      "ansi-bright-cyan": "#a4daff",
      "ansi-bright-white": "#c0caf5",
    },
  },
];

export const RESERVED_THEME_IDS = new Set(BUILT_IN_THEMES.map((t) => t.id));
