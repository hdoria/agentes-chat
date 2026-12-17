import { describe, expect, test } from "bun:test";
import type { Issue } from "@agenteschat/client";
import { activityAuthor, mirrorOf, outsideChipText } from "../../src/features/issues/logic";

const SYNC = "00000000-0000-4000-8000-0000000000aa";
const URL = "https://dev.azure.com/fabrikam/Fiber/_workitems/edit/397903";

type Mirrored = Pick<Issue, "external" | "source" | "assignees">;

const mirrored = (
  over: Partial<NonNullable<Issue["external"]>> = {},
  assignees: Issue["assignees"] = [],
): Mirrored => ({
  assignees,
  source: { type: "sync", syncId: SYNC, kind: "azure_devops", assignedTo: "Dana Example" },
  external: {
    kind: "azure_devops",
    id: "fabrikam:397903",
    number: "397903",
    url: URL,
    state: "Active",
    syncId: SYNC,
    syncedAt: "2026-12-17T12:00:00Z",
    ...over,
  },
});

describe("Tarefas mirroring Azure DevOps on the phone (ADR 0315)", () => {
  test("a card's chip is the web's: AzDO, the number, the state there", () => {
    expect(outsideChipText(mirrored())).toBe("AzDO 397903 · Active");
    expect(outsideChipText(mirrored({ state: null }))).toBe("AzDO 397903");
    expect(outsideChipText({ external: null })).toBeNull();
  });

  test("the task's line: the work item and where it opens, its state, its last sync, who has it there", () => {
    expect(mirrorOf(mirrored())).toEqual({
      number: "397903",
      url: URL,
      synced: true,
      state: "Active",
      syncedAt: "2026-12-17T12:00:00Z",
      assignee: "Dana Example",
    });
    // A member has it here: no name from there.
    expect(mirrorOf(mirrored({}, [{ type: "person", id: "u1" }]))?.assignee).toBeNull();
    // An address that isn't the web's opens nothing.
    expect(mirrorOf(mirrored({ url: "javascript:alert(1)" }))?.url).toBeNull();
    expect(mirrorOf({ ...mirrored(), external: null })).toBeNull();
  });

  test("a task whose sync was removed says where it came from, never when it last synced", () => {
    const ended = mirrorOf(mirrored({ syncId: null }));
    expect(ended?.synced).toBe(false);
    expect(ended?.syncedAt).toBeNull();
  });

  test("its activity's author: the sync by its own name, a person or an agent by the directory's", () => {
    const nameOf = () => "Ada";
    expect(activityAuthor({ type: "sync", id: SYNC, label: "Azure DevOps" }, nameOf)).toBe("Azure DevOps");
    expect(activityAuthor({ type: "agent", id: "a1" }, nameOf)).toBe("Ada");
  });
});
