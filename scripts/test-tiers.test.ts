import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import * as Schema from "effect/Schema";
import { afterEach, expect, it } from "vitest";
import { readDeclaration } from "./test-declaration.ts";

const repo = join(import.meta.dirname, "..");
const testFile = /\.test\.tsx?$/u;
const largeFile = /\.large\.test\.tsx?$/u;

const decodeManifest = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ scripts: Schema.Record(Schema.String, Schema.String) })),
);
const decodeListed = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(Schema.Struct({ file: Schema.String }))),
);
const run = (command: string, args: readonly string[], cwd = repo): string => {
  const result = spawnSync(command, args, { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")}: ${result.stderr}`);
  return result.stdout;
};

// Off: the outer run keeps its vitest caches in this node_modules, and a lockfile mismatch clears them.
const noCaches = ["--no-fsModuleCache", "--no-cache"];

const listTests = (cwd: string): readonly string[] => {
  const real = realpathSync(cwd);
  const list = ["--bun", "run", "vitest", "list", "--filesOnly", "--json", ...noCaches];
  return decodeListed(run(process.execPath, list, cwd))
    .map(({ file }) => relative(real, file))
    .toSorted();
};

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

it("runs every test file but the large ones from test:all, which filters nothing", () => {
  const { scripts } = decodeManifest(readFileSync(join(repo, "package.json"), "utf8"));
  expect(scripts["test:all"]).toBe("bun --bun run vitest run");

  const tests = run("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"])
    .split("\0")
    .filter((path) => testFile.test(path) && existsSync(join(repo, path)));
  expect(listTests(repo)).toEqual(tests.filter((path) => !largeFile.test(path)).toSorted());
  expect(
    tests.filter((path) => largeFile.test(path)),
    "No command runs large tests yet: the first one adds a vitest project and a command for large tests that only ci runs, and extends this test to check it.",
  ).toEqual([]);
}, 60_000);

it("collects .test.ts and .test.tsx files and leaves .large.test files out", () => {
  const root = mkdtempSync(join(tmpdir(), "test-tiers-"));
  roots.push(root);
  copyFileSync(join(repo, "vitest.config.ts"), join(root, "vitest.config.ts"));
  writeFileSync(join(root, "package.json"), JSON.stringify({ type: "module" }));
  symlinkSync(join(repo, "node_modules"), join(root, "node_modules"));
  mkdirSync(join(root, "src"));
  for (const file of ["a.test.ts", "b.test.tsx", "c.large.test.ts", "d.large.test.tsx", "e.ts"])
    writeFileSync(join(root, "src", file), "export {};\n");
  expect(listTests(root)).toEqual(["src/a.test.ts", "src/b.test.tsx"]);
}, 60_000);

it("selects the collection check on any change to what vitest collects", () => {
  const { components, tests } = readDeclaration(repo);
  const owner = Object.keys(tests).find((component) =>
    tests[component]?.includes("test:all scripts/test-tiers.test.ts"),
  );
  const rule = owner === undefined ? undefined : components[owner];
  const globs = Array.isArray(rule) ? rule : [];
  for (const path of [
    "package.json",
    "bun.lock",
    "vitest.config.ts",
    "packages/core/src/loop.test.ts",
    "apps/web/src/view.test.tsx",
    "apps/web/src/page.large.test.tsx",
  ])
    expect(
      globs.some((glob) => new Bun.Glob(glob).match(path)),
      path,
    ).toBe(true);
});
