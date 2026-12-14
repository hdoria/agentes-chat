import { can } from "@agenteschat/client/lib/permissions";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { settingsReady } from "@/components/SettingsOver";
import { settingsOver } from "@/pages/settings-modal";
import { settingsSearch } from "@/pages/settings-sections";

/**
 * Settings, no section named: over the page the person was on (`settingsOver`), on General for who configures the
 * workspace, else on their own account (the first section anyone opens). Older OAuth returns (`/settings?connected=…`,
 * `?review=1`) land on Conectores, where they are handled.
 */
export const Route = createFileRoute("/org/$orgId/settings")({
  validateSearch: settingsSearch,
  beforeLoad: async ({ context, location, params, search }) => {
    if (search.connected !== undefined || search.review !== undefined || search.mail !== undefined) {
      throw redirect({
        to: "/org/$orgId/settings/$section",
        params: { orgId: params.orgId, section: "connectors" },
        search,
      });
    }
    const section = context.membership && can(context.membership, "configure") ? "general" : "account";
    const under = context.shown?.();
    await settingsReady(context);
    throw redirect(settingsOver(params.orgId, under, section, search, location.hash));
  },
});
