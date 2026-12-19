import { expect, test } from "bun:test";
import type { CallBackground } from "@agenteschat/client/lib/call-backgrounds";
import { BackgroundError, turnCamera } from "../src/calls/camera";

const off: CallBackground = { id: "off", kind: "off" };
const blur: CallBackground = { id: "blur-strong", kind: "blur", radius: 16 };

/** My side of the room, keeping each turn-on's options; `refuse`: what the next turn-on throws. */
function owner(refuse: (options?: { processor?: string }) => Error | null = () => null) {
  const calls: { on: boolean; processor?: string }[] = [];
  return {
    calls,
    async setCameraEnabled(on: boolean, options?: { processor?: string }) {
      calls.push({ on, ...(options?.processor ? { processor: options.processor } : {}) });
      const error = on ? refuse(options) : null;
      if (error) throw error;
    },
  };
}

test("a camera's first turn-on with a background publishes with the cut-out already on, never plain first", async () => {
  const me = owner();
  let failed = 0;
  await turnCamera(
    me,
    true,
    false,
    blur,
    async () => "cut-out",
    () => failed++,
  );
  expect(me.calls).toEqual([{ on: true, processor: "cut-out" }]);
  expect(failed).toBe(0);
});

test("no background, a camera turning off, or one already published (its cut-out stays on it) just turns", async () => {
  const me = owner();
  const made: string[] = [];
  const make = async () => {
    made.push("x");
    return "cut-out";
  };
  await turnCamera(me, true, false, off, make, () => {});
  await turnCamera(me, false, true, blur, make, () => {});
  await turnCamera(me, true, true, blur, make, () => {});
  expect(me.calls).toEqual([{ on: true }, { on: false }, { on: true }]);
  expect(made).toEqual([]);
});

test("a cut-out that can't start turns the camera on plain and says so", async () => {
  for (const [why, make, refuse] of [
    ["it doesn't load", async () => Promise.reject(new Error("no module")), () => null],
    [
      "it doesn't start",
      async () => "cut-out",
      (o?: { processor?: string }) => (o?.processor ? new BackgroundError(new Error("no WebGL")) : null),
    ],
  ] as const) {
    const me = owner(refuse);
    let failed = 0;
    await turnCamera(me, true, false, blur, make, () => failed++);
    expect([why, failed, me.calls.at(-1)]).toEqual([why, 1, { on: true }]);
  }
});

test("a camera that refuses is the camera's problem: thrown, and no word about the background", async () => {
  const blocked = Object.assign(new Error("denied"), { name: "NotAllowedError" });
  const me = owner(() => blocked);
  let failed = 0;
  await expect(
    turnCamera(
      me,
      true,
      false,
      blur,
      async () => "cut-out",
      () => failed++,
    ),
  ).rejects.toBe(blocked);
  expect(failed).toBe(0);
  expect(me.calls).toHaveLength(1);
});
