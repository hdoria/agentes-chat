/**
 * The instructions a coding agent loads into every request stay short, run with `bun run check:boundaries`: `CLAUDE.md`
 * and the `AGENTS.md` it imports, together under 12 KB. What only some tasks need lives in `docs/map/`, and an agent
 * finds it only if `CLAUDE.md`'s index names its file.
 */
import { readdirSync, readFileSync } from "node:fs";

const MAX_BYTES = 12 * 1024;

const root = `${import.meta.dir}/..`;
const claude = readFileSync(`${root}/CLAUDE.md`, "utf8");
const agents = readFileSync(`${root}/AGENTS.md`, "utf8");
const problems: string[] = [];

const bytes = Buffer.byteLength(claude) + Buffer.byteLength(agents);
if (bytes >= MAX_BYTES)
  problems.push(
    `CLAUDE.md and AGENTS.md are ${bytes} bytes together, over ${MAX_BYTES}: move a feature's details to docs/map/`,
  );

const imports = [...claude.matchAll(/^@(\S+)/gm)].map((match) => match[1]);
if (imports.join() !== "AGENTS.md") problems.push("CLAUDE.md imports AGENTS.md and nothing else: imports load too");

const indexed = new Set([...claude.matchAll(/^\| `([\w-]+\.md)` \|/gm)].map((match) => match[1]));
const present = new Set(readdirSync(`${root}/docs/map`));
for (const name of present) if (!indexed.has(name)) problems.push(`docs/map/${name} is not in CLAUDE.md's index`);
for (const name of indexed) if (!present.has(name ?? "")) problems.push(`CLAUDE.md names docs/map/${name}, not there`);

for (const problem of problems) console.error(problem);
if (problems.length > 0) process.exit(1);
console.log("agent docs ok");
