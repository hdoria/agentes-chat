import type { Meta, StoryObj } from "@storybook/react-vite";
import { ORG_ID } from "../app";
import { settingsScreen } from "./page";

const meta = {
  title: "Web/Settings/General",
  parameters: { covers: { route: "/org/$orgId/settings/$section" } },
} satisfies Meta;
export default meta;

/** The workspace's own settings, as its owner sees them. */
export const General: StoryObj = { ...settingsScreen(`/org/${ORG_ID}/settings/general`), tags: ["long-text"] };

export const SkipNewMemberAgentSetup: StoryObj = settingsScreen(`/org/${ORG_ID}/settings/general`, {
  state: { skipMemberAgentOnboarding: true },
});

/** Settings with no section named: General opens. */
export const NoSectionNamed: StoryObj = {
  ...settingsScreen(`/org/${ORG_ID}/settings`),
  parameters: { layout: "fullscreen", covers: { route: "/org/$orgId/settings" } },
};
