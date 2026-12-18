import { expect, test } from "bun:test";
import { liveActivityFace } from "../src";

// Guards 65f50d0e28: the widgets directory comes from the phone app. Its trailing slashes were cut with `/\/+$/`,
// which reads a long run of slashes that doesn't end the path again from each of its slashes: about 3.5 s for this
// path. Cut from the end by hand, it is one pass, and every trailing slash still goes.
test("a face's path loses all of the directory's trailing slashes, and a long run of slashes is read in time", () => {
  expect(liveActivityFace("/var/mobile/widgets///", "x1")).toBe("file:///var/mobile/widgets/faces/x1.png");

  const dir = `/var${"/".repeat(100_000)}widgets`;
  const started = performance.now();
  const face = liveActivityFace(dir, "x1");
  // One pass over the path on a busy runner is far below this; the old read took seconds.
  expect(performance.now() - started).toBeLessThan(200);
  expect(face?.endsWith("/widgets/faces/x1.png")).toBe(true);
});
