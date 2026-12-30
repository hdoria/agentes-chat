/**
 * Brings another branch's changes to `CLAUDE.md` into `docs/map/`: `bun scripts/port-map.ts upstream/main [since]`.
 *
 * Upstream keeps the map inside `CLAUDE.md`; here each of its lines lives, word for word, in a file of `docs/map/`. A
 * merge that conflicts in `CLAUDE.md` keeps ours, then runs this before the merge is committed: a line the other
 * branch changed since the common commit replaces ours when ours is still as it was. Everything else it changed there
 * is printed, to place by hand. Once the merge is committed, pass the common commit it had as `since`.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

/** What a line is about, which outlives edits to it: its words up to the first `:`, `(` or `;`. */
const subject = (line: string) => line.split(/[:(;]/, 1)[0] ?? line;

const linesOf = (text: string) => text.split("\n").filter((line) => line.trim() !== "");

/**
 * The map's files with the other branch's edits in place, and each of its changes since `before` that has no line of
 * ours to replace.
 */
export function portMap(before: string, after: string, files: ReadonlyMap<string, string>) {
  const was = linesOf(before);
  const is = linesOf(after);
  const removed = new Set(was.filter((line) => !is.includes(line)));
  const ported = new Map(files);
  const byHand: string[] = [];
  let count = 0;
  for (const line of is.filter((l) => !was.includes(l))) {
    const same = (l: string) => l.startsWith("- ") && subject(l) === subject(line);
    // Two of a subject on either side: which became which is a person's call.
    const old = is.filter(same).length === 1 && was.filter(same).length === 1 ? was.find(same) : undefined;
    if (old) removed.delete(old);
    const home = old && [...ported].find(([, text]) => text.split("\n").includes(old));
    if (!home) {
      byHand.push(old ? `changed there, and not as it was here: ${line}` : `new there: ${line}`);
      continue;
    }
    const lines = home[1].split("\n");
    lines[lines.indexOf(old)] = line;
    ported.set(home[0], lines.join("\n"));
    count++;
  }
  byHand.push(...[...removed].map((line) => `gone there: ${line}`));
  return { files: ported, count, byHand };
}

if (import.meta.main) {
  const git = async (...args: string[]) => (await Bun.$`git ${args}`.quiet().text()).trimEnd();
  const [ref, since] = Bun.argv.slice(2);
  if (!ref) throw new Error("usage: bun scripts/port-map.ts <ref> [since]");
  const base = since ?? (await git("merge-base", "HEAD", ref));
  if (base === (await git("rev-parse", `${ref}^{commit}`)))
    throw new Error(`${ref} is merged already: pass the common commit the merge had as the second argument`);

  const dir = `${import.meta.dir}/../docs/map`;
  const ours = new Map(readdirSync(dir).map((name) => [name, readFileSync(`${dir}/${name}`, "utf8")]));
  const theirs = await git("show", `${ref}:CLAUDE.md`);
  const { files, count, byHand } = portMap(await git("show", `${base}:CLAUDE.md`), theirs, ours);
  for (const [name, text] of files) writeFileSync(`${dir}/${name}`, text);
  console.log([`${count} lines ported from ${ref}, ${byHand.length} to place by hand`, ...byHand].join("\n\n"));
}
