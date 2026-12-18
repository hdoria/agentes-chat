import { expect, test } from "bun:test";
import { commandWords } from "../src/command-policy";

// Guards 702aab9a04: a line the policy can't parse plainly is read word by word, each word without the quotes and
// substitution marks around it. Those marks were trimmed with `[)'"`};]+$`, which reads a long run of closing marks
// that doesn't end the word again from each of its marks: about 3.5 s for this word. The run is agent-written text.
test("a word's closing marks are trimmed, and a long run of them inside a word is read in time", () => {
  expect(commandWords('cat $(x) "notes.txt")')).toEqual([["cat", "x", "notes.txt"]]);
  expect(commandWords("echo $(cat 'a.txt'}`")).toEqual([["echo", "cat", "a.txt"]]);
  expect(commandWords("cat $(x '')")).toEqual([["cat", "x", ""]]);

  const flood = `${"}".repeat(100_000)}x`;
  const started = performance.now();
  expect(commandWords(`cat $(x ${flood}`)).toEqual([["cat", "x", flood]]);
  // One pass over the word on a busy runner is far below this; the old read took seconds.
  expect(performance.now() - started).toBeLessThan(200);
});
