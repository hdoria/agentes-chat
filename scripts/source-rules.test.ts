/**
 * Rules about where code may reach for something, read from the server's own source: each holds today, and this
 * keeps it holding.
 *
 * - Drizzle's operators come from `@agenteschat/db`, never `drizzle-orm` (the one place that pins and wraps them).
 * - A model provider's SDK is imported only in `packages/providers`: every call goes through its adapters and the
 *   Model Gateway, which checks the budget and records the cost (ADR 0007).
 * - The server reads its settings through `packages/config` (`schema.ts`, documented in `.env.example`), never
 *   straight from the environment, but for the reads listed in `ENVIRONMENT_READS` with their reason.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Glob } from "bun";

const root = `${import.meta.dir}/..`;

function sources(patterns: string[]): Map<string, string> {
  const files = new Map<string, string>();
  for (const pattern of patterns)
    for (const path of new Glob(pattern).scanSync({ cwd: root }))
      if (!/(\.test\.|\/test\/|\.d\.ts$)/.test(path)) files.set(path, "");
  for (const path of files.keys()) files.set(path, readFileSync(`${root}/${path}`, "utf8"));
  return files;
}

const everySource = sources(["apps/*/src/**/*.{ts,tsx}", "packages/*/src/**/*.{ts,tsx}", "apps/server/runner/**/*.ts"]);
const serverSide = sources([
  "apps/server/src/**/*.ts",
  "packages/{engine,adapters,providers,db,live,modules}/src/**/*.ts",
]);

/** Lines that are code, not a comment. */
function codeLines(text: string) {
  return text.split("\n").filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line));
}

function importing(files: Map<string, string>, from: RegExp, outside: string) {
  return [...files]
    .filter(([path, text]) => !path.startsWith(outside) && codeLines(text).some((l) => from.test(l)))
    .map(([path]) => path);
}

/**
 * The environment reads that are not settings: what tells the server where it runs or how it was started, what a
 * program it starts needs, and the raw values a setting's warning names.
 */
const ENVIRONMENT_READS: Record<string, string> = {
  "apps/server/src/native.ts":
    "the native install's own launcher: its env file, `DATABASE_URL` to migrate, the service manager",
  "apps/server/src/start.ts": "names product analytics settings left unused, which only the raw environment holds",
  "packages/adapters/src/host-stats.ts": "whether the server runs under Kubernetes",
  "packages/engine/src/speech-local.ts": "the speech program it starts gets the server's PATH",
  "packages/engine/src/wiki-git-repository.ts":
    "the git it starts gets the server's PATH and nothing else of its environment",
};

/** Files that only name `process.env` in text: the run_code tool tells the agent where its keys are. */
const NAMES_IT = new Set(["packages/engine/src/sandbox-tools.ts"]);

describe("where the server reaches for things", () => {
  test("the sweep reads the source it means to", () => {
    expect(everySource.size).toBeGreaterThan(3000);
    expect(serverSide.has("packages/engine/src/gateway.ts")).toBe(true);
  });

  test("Drizzle comes only through @agenteschat/db", () => {
    expect(importing(everySource, /from ["']drizzle-orm/, "packages/db/")).toEqual([]);
  });

  test("model providers' SDKs are imported only in packages/providers", () => {
    const sdk = /from ["'](@anthropic-ai\/sdk|openai|@google\/genai|@google\/generative-ai|@mistralai\/[^"']+)["']/;
    expect(importing(everySource, sdk, "packages/providers/")).toEqual([]);
  });

  test("settings come from packages/config, but for the listed reads", () => {
    const reading = [...serverSide]
      .filter(([, text]) => codeLines(text).some((l) => /\b(process\.env|Bun\.env)\b/.test(l)))
      .map(([path]) => path)
      .filter((path) => !(path in ENVIRONMENT_READS) && !NAMES_IT.has(path));
    expect(reading).toEqual([]);
  });

  test("each listed read is still there", () => {
    for (const path of Object.keys(ENVIRONMENT_READS)) expect(serverSide.get(path) ?? "").toMatch(/process\.env/);
  });
});
