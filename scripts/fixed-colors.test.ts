import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DRAWINGS, FIXED, withoutFixed } from "./fixed-colors";
import { lineAt } from "./ui-check";
import { rawColors, scriptColors, workingTree } from "./ui-counters";

const ROOT = join(import.meta.dir, "..");

test("every drawing is a file of the repository", () => {
  expect(DRAWINGS.filter((file) => !existsSync(join(ROOT, file)))).toEqual([]);
});

test("every fixed text matches exactly as many lines with a literal color as its entries say", () => {
  const tree = new Map(workingTree(ROOT));
  const expected = new Map<string, number>();
  for (const f of FIXED) expected.set(`${f.file}\n${f.text}`, (expected.get(`${f.file}\n${f.text}`) ?? 0) + f.times);
  const found = new Map<string, number>();
  for (const key of expected.keys()) {
    const [file = "", text = ""] = key.split("\n");
    const source = tree.get(file) ?? "";
    const lines = source.split("\n");
    const find = /\.tsx?$/.test(file) ? scriptColors : rawColors;
    const withColor = new Set(find(source).map((at) => lineAt(source, at)));
    found.set(key, [...withColor].filter((n) => (lines[n - 1] ?? "").includes(text)).length);
  }
  expect(Object.fromEntries(found)).toEqual(Object.fromEntries(expected));
});

test("an entry takes out only as many lines as it says: one more with its text still counts", () => {
  const hit = (line: number) => ({ file: "apps/web/src/components/welcome.css", line, text: "background: #2b74e6;" });
  expect(withoutFixed([hit(11), hit(40)]).map((h) => h.line)).toEqual([40]);
});

test("a line with several colors is taken out once, with all of them", () => {
  const text = "background: linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00);";
  const hits = Array.from({ length: 7 }, () => ({ file: "packages/ui/src/styles/components.css", line: 9, text }));
  expect(withoutFixed(hits)).toEqual([]);
});
