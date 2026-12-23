import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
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
import { readDeclaration } from "./tiers/test-declaration.ts";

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

const listTests = (cwd: string, options: readonly string[] = []): readonly string[] => {
  const real = realpathSync(cwd);
  // Off: a run without the repo's lockfile clears the outer run's fs module cache in node_modules.
  const list = ["--bun", "run", "vitest", "list", "--filesOnly", "--json", "--no-fsModuleCache"];
  return decodeListed(run(process.execPath, [...list, ...options], cwd))
    .map(({ file }) => relative(real, file))
    .toSorted();
};

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const vitestCaches = [".vite", ".vitest-cache"];

const modulesWithOwnCaches = (): string => {
  const modules = mkdtempSync(join(tmpdir(), "test-tiers-modules-"));
  roots.push(modules);
  for (const name of readdirSync(join(repo, "node_modules")))
    if (!vitestCaches.includes(name))
      symlinkSync(join(repo, "node_modules", name), join(modules, name));
  for (const cache of vitestCaches) {
    mkdirSync(join(modules, cache));
    writeFileSync(join(modules, cache, "outer"), `outer ${cache}`);
  }
  return modules;
};

const cacheFiles = (modules: string): Readonly<Record<string, string>> =>
  Object.fromEntries(
    vitestCaches.flatMap((cache) =>
      readdirSync(join(modules, cache), { recursive: true, withFileTypes: true }).map((entry) => {
        const path = join(entry.parentPath, entry.name);
        return [relative(modules, path), entry.isFile() ? readFileSync(path, "utf8") : "directory"];
      }),
    ),
  );

it("runs every test file but the large ones from test:all, and every large one from test:large, neither of which filters anything", () => {
  const { scripts } = decodeManifest(readFileSync(join(repo, "package.json"), "utf8"));
  expect(scripts["test:all"]).toBe("bun --bun run vitest run");
  expect(scripts["test:large"]).toBe("bun --bun run vitest run --config vitest.large.config.ts");

  const tests = run("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"])
    .split("\0")
    .filter((path) => testFile.test(path) && existsSync(join(repo, path)));
  expect(listTests(repo)).toEqual(tests.filter((path) => !largeFile.test(path)).toSorted());
  expect(listTests(repo, ["--config", "vitest.large.config.ts"])).toEqual(
    tests.filter((path) => largeFile.test(path)).toSorted(),
  );
}, 60_000);

it("collects .test.ts and .test.tsx files and leaves .large.test files out", () => {
  const root = mkdtempSync(join(tmpdir(), "test-tiers-"));
  roots.push(root);
  copyFileSync(join(repo, "vitest.config.ts"), join(root, "vitest.config.ts"));
  mkdirSync(join(root, "scripts"));
  copyFileSync(
    join(repo, "scripts/vitest-text-imports.ts"),
    join(root, "scripts/vitest-text-imports.ts"),
  );
  writeFileSync(join(root, "package.json"), JSON.stringify({ type: "module" }));
  symlinkSync(join(repo, "node_modules"), join(root, "node_modules"));
  mkdirSync(join(root, "src"));
  for (const file of ["a.test.ts", "b.test.tsx", "c.large.test.ts", "d.large.test.tsx", "e.ts"])
    writeFileSync(join(root, "src", file), "export {};\n");
  expect(listTests(root)).toEqual(["src/a.test.ts", "src/b.test.tsx"]);
}, 60_000);

it("lists without writing to the vitest caches in the node_modules it links", () => {
  const modules = modulesWithOwnCaches();
  const root = mkdtempSync(join(tmpdir(), "test-tiers-"));
  roots.push(root);
  writeFileSync(join(root, "package.json"), JSON.stringify({ type: "module" }));
  symlinkSync(modules, join(root, "node_modules"));
  writeFileSync(join(root, "a.test.ts"), "export {};\n");
  expect([listTests(root), cacheFiles(modules)]).toEqual([
    ["a.test.ts"],
    { ".vite/outer": "outer .vite", ".vitest-cache/outer": "outer .vitest-cache" },
  ]);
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
    "vitest.large.config.ts",
    "scripts/vitest-text-imports.ts",
    "packages/kernel/src/loop.test.ts",
    "plugins/web/src/view.test.tsx",
    "plugins/web/src/page.large.test.tsx",
  ])
    expect(
      globs.some((glob) => new Bun.Glob(glob).match(path)),
      path,
    ).toBe(true);
});
