import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Schema from "effect/Schema";
import { afterEach, expect, it } from "vitest";

const repo = join(import.meta.dirname, "..");
const { scripts } = Schema.decodeSync(
  Schema.fromJsonString(Schema.Struct({ scripts: Schema.Record(Schema.String, Schema.String) })),
)(readFileSync(join(repo, "package.json"), "utf8"));
const checks = Object.keys(scripts).filter((name) => name.startsWith("lint:"));
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const lines = (text: string, pattern: RegExp): ReadonlyArray<string> =>
  text.split("\n").flatMap((line) => pattern.exec(line)?.slice(1, 2) ?? []);
const problem = "found a problem";

const run = (failing: ReadonlyArray<string>) => {
  const root = mkdtempSync(join(tmpdir(), "lint-script-"));
  roots.push(root);
  const stubs = checks.map((name) => [
    name,
    failing.includes(name)
      ? `echo ran ${name}; echo ${name} ${problem} >&2; exit 1`
      : `echo ran ${name}`,
  ]);
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ scripts: { lint: scripts.lint, ...Object.fromEntries(stubs) } }),
  );
  return spawnSync(process.execPath, ["run", "lint"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1" },
  });
};

const duration = /\d+(?:\.\d+)?m?s\b/gu;
const linesAbout = (output: string, name: string): ReadonlyArray<string> =>
  output
    .split("\n")
    .filter((line) => line.includes(name) && !line.includes(problem))
    .map((line) => line.replaceAll(duration, "<duration>"));

const saidOnlyWhenFailing = (output: string, passingOutput: string) =>
  checks.filter((name) => {
    const usual = new Set(linesAbout(passingOutput, name));
    return linesAbout(output, name).some((line) => !usual.has(line));
  });

const lint = (failing: ReadonlyArray<string>) => {
  const result = run(failing);
  const passing = run([]);
  return {
    passed: result.status === 0,
    ran: lines(result.stdout, /\bran (lint:\S+)$/u),
    said: lines(result.stderr, /\b(lint:\S+) found a problem$/u),
    failed: saidOnlyWhenFailing(
      `${result.stdout}\n${result.stderr}`,
      `${passing.stdout}\n${passing.stderr}`,
    ),
  };
};

it("runs every lint: check in order and passes when none fails", () => {
  expect(checks.map((name) => [name, scripts[name]])).toEqual([
    ["lint:oxlint", "oxlint"],
    ["lint:deps", "bun scripts/check-deps.ts"],
    ["lint:tiers", "bun scripts/check-test-tiers.ts"],
    ["lint:layout", "bun scripts/check-layout.ts"],
    ["lint:locators", "bun scripts/check-test-locators.ts"],
    ["lint:session-data", "bun scripts/check-session-data.ts"],
    ["lint:exports", "knip"],
    ["lint:mutants", "catchwire check"],
  ]);
  expect(lint([])).toStrictEqual({ passed: true, ran: checks, said: [], failed: [] });
});

it("fails naming a failing check, and still runs the checks after it", () => {
  expect(lint(["lint:deps"])).toStrictEqual({
    passed: false,
    ran: checks,
    said: ["lint:deps"],
    failed: ["lint:deps"],
  });
});

it("runs and names each of two failing checks in different positions", () => {
  expect(lint(["lint:oxlint", "lint:layout"])).toStrictEqual({
    passed: false,
    ran: checks,
    said: ["lint:oxlint", "lint:layout"],
    failed: ["lint:oxlint", "lint:layout"],
  });
});
