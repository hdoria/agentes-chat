import { expect, test } from "bun:test";
import { splitLearned } from "../src";

// Guards 42e1296c24: a "## Learned" bullet was read with `^\s*[-*]\s+(.*)$`. On a line that ends in a carriage return
// (instructions pasted from Windows), `(.*)` stops before it and `$` fails: the bullet was lost and stayed in the
// instructions. Read with string steps, it is found and its carriage return is trimmed with the rest of its spaces.
test("a Learned bullet on a line that ends in a carriage return is still a lesson", () => {
  expect(splitLearned("Seja breve.\r\n\r\n## Learned\r\n- Uma.\r\n*  Duas.\r\n")).toEqual({
    instructions: "Seja breve.",
    lessons: ["Uma.", "Duas."],
  });
});

// Guards 42e1296c24: on that same line the pattern gave back its spaces one at a time and read the rest again for
// each: about 3.5 s for this line, in the server's own thread.
test("a Learned bullet is read in time, however many spaces it holds", () => {
  const started = performance.now();
  const split = splitLearned(`## Learned\n-${" ".repeat(100_000)}a\r`);
  // One pass over the line on a busy runner is far below this; the old read took seconds.
  expect(performance.now() - started).toBeLessThan(200);
  expect(split).toEqual({ instructions: "", lessons: ["a"] });
});
