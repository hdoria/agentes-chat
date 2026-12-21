import { isRightHand } from "@agenteschat/client/lib/right-hand";
import { createFileRoute, Navigate, redirect } from "@tanstack/react-router";
import { useOrg } from "@/components/org-context";
import { settingsReady } from "@/components/SettingsOver";
import { useDirectory } from "@/hooks/useDirectory";
import { settingsOver } from "@/pages/settings-modal";
import {
  isSettingsSection,
  MOVED_SETTINGS_SECTIONS,
  RIGHT_HAND_SECTION,
  settingsSearch,
} from "@/pages/settings-sections";

/** The right hand's settings are its own page: its old settings address opens that, the settings while it loads. */
function RightHandRedirect() {
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  const agent = dir.agents.find(isRightHand);
  if (dir.loading) return null;
  return agent ? (
    <Navigate to="/org/$orgId/agents/$agentId" params={{ orgId: org.id, agentId: agent.id }} replace />
  ) : (
    <Navigate to="/org/$orgId/settings" params={{ orgId: org.id }} replace />
  );
}

/**
 * One settings section per URL: `/settings/connectors` (OAuth returns here with `?connected`/`?review=1`/`?mail`). It
 * opens over the page the person was on (`settingsOver`), with what the section reads.
 */
export const Route = createFileRoute("/org/$orgId/settings_/$section")({
  validateSearch: settingsSearch,
  beforeLoad: async ({ context, location, params, search }) => {
    // Skills is a page of its own now: its old address (notices, cards, the phone's links) opens it, at the skill.
    if (params.section === "skills")
      throw search.skill
        ? redirect({
            to: "/org/$orgId/skills/$skillId",
            params: { orgId: params.orgId, skillId: search.skill },
            replace: true,
          })
        : redirect({
            to: "/org/$orgId/skills",
            params: { orgId: params.orgId },
            search: { install: search.install, connected: search.connected, agent: search.agent },
            replace: true,
          });
    // Linking an outside app was a part of Notificações: its emailed links (`?link=asked`) open Contas vinculadas.
    if (params.section === "notifications" && search.link !== undefined)
      throw redirect({
        to: "/org/$orgId/settings/$section",
        params: { ...params, section: "links" },
        search,
        replace: true,
      });
    // The admins' e-mail about a request (`?request=…&do=…`) names Members: requests are answered in Convites now.
    const moved =
      params.section === "members" && search.request !== undefined
        ? "invites"
        : MOVED_SETTINGS_SECTIONS[params.section];
    if (moved)
      throw redirect({
        to: "/org/$orgId/settings/$section",
        params: { ...params, section: moved },
        // The old address of the AI accounts opens them, not Uso (ADR 0296).
        search: params.section === "keys" ? { ...search, tab: "accounts" as const } : search,
        replace: true,
      });
    if (params.section === RIGHT_HAND_SECTION) return;
    if (!isSettingsSection(params.section)) {
      throw redirect({ to: "/org/$orgId/settings", params: { orgId: params.orgId } });
    }
    const under = context.shown?.();
    await settingsReady(context);
    throw redirect(settingsOver(params.orgId, under, params.section, search, location.hash));
  },
  component: RightHandRedirect,
});
