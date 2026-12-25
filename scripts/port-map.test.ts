import { describe, expect, test } from "bun:test";
import { portMap } from "./port-map";

const files = (...lines: string[]) => new Map([["server.md", ["# The server", "", ...lines, ""].join("\n")]]);
const port = (before: string[], after: string[], ours = before) => {
  const { files: ported, count, byHand } = portMap(before.join("\n"), after.join("\n"), files(...ours));
  return { map: ported.get("server.md"), count, byHand };
};

describe("bringing another branch's map into docs/map", () => {
  test("a line it changed replaces ours, word for word", () => {
    const result = port(["- Boot: `a.ts`.", "- Jobs: `b.ts`."], ["- Boot: `a.ts` ($1, $&).", "- Jobs: `b.ts`."]);
    expect(result.map).toBe("# The server\n\n- Boot: `a.ts` ($1, $&).\n- Jobs: `b.ts`.\n");
    expect(result).toMatchObject({ count: 1, byHand: [] });
  });

  test("a line changed here too stays ours and is printed", () => {
    const result = port(["- Boot: `a.ts`."], ["- Boot: `theirs.ts`."], ["- Boot: `ours.ts`."]);
    expect(result.map).toContain("- Boot: `ours.ts`.");
    expect(result.byHand).toEqual(["changed there, and not as it was here: - Boot: `theirs.ts`."]);
  });

  test("a new line about the subject of one that stayed doesn't take its place", () => {
    const result = port(["- Vault (ADR 1): a."], ["- Vault (ADR 1): a.", "- Vault (ADR 2): b."]);
    expect(result.map).toContain("- Vault (ADR 1): a.");
    expect(result.byHand).toEqual(["new there: - Vault (ADR 2): b."]);
  });

  test("two lines about one subject are never told apart by guessing", () => {
    const result = port(["- Vault (1): a.", "- Vault (2): b."], ["- Vault (2): c."]);
    expect(result.map).toBe("# The server\n\n- Vault (1): a.\n- Vault (2): b.\n");
    expect(result.byHand).toEqual([
      "new there: - Vault (2): c.",
      "gone there: - Vault (1): a.",
      "gone there: - Vault (2): b.",
    ]);
  });

  test("a rule added or removed above the map is printed, never dropped", () => {
    const result = port(["- Env vars in one file.", "## Map"], ["A paragraph.", "## Map"]);
    expect(result.byHand).toEqual(["new there: A paragraph.", "gone there: - Env vars in one file."]);
  });
});
