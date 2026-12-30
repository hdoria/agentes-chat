import type { Meta, StoryObj } from "@storybook/react-vite";
import { ORG_ID } from "../app";
import { dialogOpen } from "../plays";
import { settingsScreen } from "./page";

const meta = {
  title: "Web/Settings/Roles",
  parameters: { covers: { route: "/org/$orgId/settings/$section" } },
} satisfies Meta;
export default meta;

/** Settings › Roles, as the workspace's owner sees it. */
export const Roles: StoryObj = { ...settingsScreen(`/org/${ORG_ID}/settings/roles`), tags: ["long-text"] };

/** Create role, opened by the page's own search parameter. */
export const CreateRole: StoryObj = settingsScreen(`/org/${ORG_ID}/settings/roles?create=1`, {
  play: async () => {
    await dialogOpen("Create role");
  },
});
