import type { ApiClient } from "@agenteschat/client";
import type { QueryClient } from "@tanstack/react-query";
import type { ParsedLocation } from "@tanstack/react-router";

/** What route guards (`beforeLoad`) get from the router. */
export interface RouterContext {
  queryClient: QueryClient;
  api: ApiClient;
  /**
   * The page the router last finished showing (its `resolvedLocation`), read while the next one loads: where Settings
   * open over (`settingsOver`). None on the first page of a tab.
   */
  shown?: () => ParsedLocation | undefined;
}
