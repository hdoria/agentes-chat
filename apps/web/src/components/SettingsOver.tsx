import { authConfigQuery } from "@agenteschat/client";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { Suspense } from "react";
import type { RouterContext } from "@/app/router-context";
import { lazyDialog } from "@/lib/lazy-dialog";
import { isSettingsPath, settingsOpen, withoutSettings, withSettings } from "@/pages/settings-modal";
import { settingsSearch } from "@/pages/settings-sections";

// The settings' code comes when they first open (or in the background once the workspace is up), never with its first
// page.
const SettingsDialog = lazyDialog(() => import("@/pages/SettingsPage").then((m) => m.SettingsDialog));

/**
 * What the settings draw with, fetched before an address that opens them lands (their old addresses, a `?settings=`
 * link): their code and the server's sign-in settings they read first (`SettingsPage`). They then come up with the
 * page, before a dialog that address opens over them (`?connect=ai`): two dialogs that come up at once would each hide
 * the other from a screen reader. A fetch that fails is left for their own open to try again.
 */
export const settingsReady = (context: RouterContext): Promise<void> =>
  Promise.all([SettingsDialog.load(), context.queryClient.ensureQueryData(authConfigQuery(context.api))]).then(
    () => undefined,
    () => undefined,
  );

/**
 * Settings over the page the person is on, while its address says so (`?settings=<section>`, `settings-modal.ts`):
 * the workspace's shell holds this on every page. Esc and its × take the mark off the address, and the page is as it
 * was.
 */
export function SettingsOver() {
  // The address as it is, so they come up with the page, under what that address opens over them (`?connect=ai`).
  // On the way through an old settings address (a link inside them, `/settings/<section>`, sent back here) the one the
  // router last finished keeps them up, never closing for that moment.
  const search =
    useRouterState({
      select: (s) =>
        (isSettingsPath(s.location.pathname) ? s.resolvedLocation?.search : s.location.search) as
          | Record<string, unknown>
          | undefined,
    }) ?? {};
  const navigate = useNavigate();
  const section = settingsOpen(search);
  if (!section) return null;
  const { connected, outcome, review, mail, account, agent, person, tab, create, service } = settingsSearch(search);
  return (
    <Suspense fallback={null}>
      <SettingsDialog
        section={section}
        connected={connected}
        outcome={outcome}
        review={review !== undefined}
        mail={mail}
        account={account}
        agent={agent}
        person={person}
        usageTab={tab}
        create={create !== undefined}
        service={service}
        onSection={(next) =>
          void navigate({ to: ".", search: ((prev: Record<string, unknown>) => withSettings(prev, next)) as never })
        }
        onClose={() =>
          void navigate({ to: ".", search: ((prev: Record<string, unknown>) => withoutSettings(prev)) as never })
        }
      />
    </Suspense>
  );
}
