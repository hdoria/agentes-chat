import { describe, expect, test } from "bun:test";
import { fakeSfuServer, MARK_SCENARIOS } from "../src/calls/testing";
import { type CallMarks, handValue, marksOf, marksOfAttributes, NO_MARKS } from "../src/lib/call-room";

/** Each media path's way to its marks: the room's attributes, or the `sfu` list's marks. */
const PATHS: { path: "room" | "sfu"; read(s: (typeof MARK_SCENARIOS)[number]): CallMarks }[] = [
  { path: "room", read: (s) => marksOfAttributes(s.room ?? {}) },
  { path: "sfu", read: (s) => marksOf(s.sfu) },
];

describe.each(PATHS)("a call's marks on the $path media", ({ path, read }) => {
  test.each(MARK_SCENARIOS.filter((s) => path === "sfu" || s.room))("$name", (s) => {
    expect(read(s)).toEqual(s.shows);
  });

  test("my own raised hand reads back as when it went up", async () => {
    const at = 1_765_000_000_123;
    if (path === "room") {
      expect(marksOfAttributes({ hand: handValue(true, at) }).hand).toBe(at);
      expect(marksOfAttributes({ hand: handValue(false, at) }).hand).toBeNull();
      return;
    }
    const server = fakeSfuServer();
    const up = await server.media({ op: "state", sessionId: "s1", mic: true, camera: false, screen: false, hand: at });
    expect(up.op === "state" && marksOf(up.marks?.[server.me]).hand).toBe(at);
    const down = await server.media({
      op: "state",
      sessionId: "s1",
      mic: true,
      camera: false,
      screen: false,
      hand: null,
    });
    expect(down.op === "state" && marksOf(down.marks?.[server.me]).hand).toBeNull();
  });
});

test("marks that make no sense are the defaults", () => {
  expect(marksOf(null)).toEqual(NO_MARKS);
  expect(marksOf("quiet")).toEqual(NO_MARKS);
  expect(marksOf({ hand: -5, quiet: "yes", screen: 1, camera: "off", scene: "../etc" })).toEqual(NO_MARKS);
  expect(marksOfAttributes({ hand: "soon", quiet: "true", screen: "1", scene: "Not A Scene" })).toEqual(NO_MARKS);
});
