import type { OrgSummary } from "@agenteschat/client";
import { createContext, useContext } from "react";
import { useOrgMaybe } from "@/providers/org";

/**
 * The workspace the AI panels connect for: the one chosen in the app, or, in the first run (before one is chosen),
 * the one just created there (`AiOrgProvider`).
 */
export interface AiOrg {
  orgId: string;
  org: OrgSummary | null;
}

const AiOrgContext = createContext<AiOrg | null>(null);

export function useAiOrg(): AiOrg {
  const given = useContext(AiOrgContext);
  const chosen = useOrgMaybe();
  return given ?? { orgId: chosen?.orgId ?? "", org: chosen?.org ?? null };
}
