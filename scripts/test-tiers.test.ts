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
import { dirname, join, relative } from "node:path";
import * as Schema from "effect/Schema";
import { afterEach, expect, it } from "vitest";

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

const treeWithConfig = (): string => {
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
  return root;
};

it("collects .test.ts and .test.tsx files and leaves .large.test files out", () => {
  const root = treeWithConfig();
  for (const file of ["a.test.ts", "b.test.tsx", "c.large.test.ts", "d.large.test.tsx", "e.ts"])
    writeFileSync(join(root, "src", file), "export {};\n");
  expect(listTests(root)).toEqual(["src/a.test.ts", "src/b.test.tsx"]);
}, 60_000);

it("selects with --changed the tests that import a changed file, and every test for a change to what no import reaches", () => {
  const root = treeWithConfig();
  writeFileSync(join(root, ".gitignore"), "node_modules\n");
  writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n");
  writeFileSync(join(root, "src/a.test.ts"), `import "./a.ts";\n`);
  writeFileSync(join(root, "src/b.test.ts"), "export {};\n");
  const git = (...args: readonly string[]) =>
    run("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], root);
  git("init", "--quiet");
  git("add", "--all");
  git("commit", "--quiet", "--message", "base");
  const selectedBy = (path: string): readonly string[] => {
    const file = join(root, path);
    const before = existsSync(file) ? readFileSync(file, "utf8") : undefined;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${before ?? ""}\n`);
    const selected = listTests(root, ["--changed", "HEAD"]);
    if (before === undefined) rmSync(file);
    else writeFileSync(file, before);
    return selected;
  };

  expect(selectedBy("src/a.ts")).toEqual(["src/a.test.ts"]);
  for (const path of [
    "bun.lock",
    "package.json",
    "packages/a/package.json",
    "patches/effect@4.0.0.patch",
    "tsconfig.base.json",
    "plugins/a/tsconfig.json",
    "vitest.config.ts",
    "vitest.large.config.ts",
    "scripts/vitest-text-imports.ts",
  ])
    expect([path, selectedBy(path)]).toEqual([path, ["src/a.test.ts", "src/b.test.ts"]]);
}, 120_000);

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
