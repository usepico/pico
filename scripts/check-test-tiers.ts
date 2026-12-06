import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { dirname, extname, join, relative } from "node:path";
import { workspacePackages } from "./check-deps.ts";
import { picoName } from "./package-exports.ts";
import { browserUse, spawnUse } from "./process-starts.ts";
import { effectWait, realTimeUse } from "./real-clock.ts";
import {
  checkDeclaration,
  type Declaration,
  declarationFile,
  largeFile,
  readDeclaration,
  suiteCommand,
  testFile,
} from "./test-declaration.ts";
import {
  describeSignal,
  firstSignal,
  type Reading,
  type Signal,
  type Source,
  sourceReader,
} from "./tier-source.ts";

const helperDir = /(?:^|\/)test\//u;
const codeFile = /\.[cm]?[jt]sx?$/u;
const dataFile = /\.(?:json|css)$/u;
type Reader = (path: string, reading: Reading) => Source;
type Packages = ReturnType<typeof workspacePackages>;
type Followed = { readonly paths: readonly string[] } | { readonly why: string };
type Unfollowed = { readonly from: string; readonly specifier: string; readonly why: string };

const resolveSpecifier = (specifier: string, dir: string): string | undefined => {
  try {
    return Bun.resolveSync(specifier, dir);
  } catch {
    return undefined;
  }
};

const inRepo = (path: string): boolean => !path.startsWith("..");

const fileAt = (root: string, resolved: string, named: string): Followed => {
  const real = realpathSync(resolved);
  const path = relative(root, real);
  if (!inRepo(path)) return { why: `${named} resolves to ${real}, outside the repository` };
  if (codeFile.test(path) || extname(path) === "") return { paths: [path] };
  if (dataFile.test(path)) return { paths: [] };
  return { why: `unknown file extension "${extname(path)}" for ${path}` };
};

const localFile = (root: string, from: string, specifier: string): Followed => {
  if (!specifier.startsWith(".")) return { paths: [] };
  const resolved = resolveSpecifier(specifier, join(root, dirname(from)));
  return resolved === undefined ? { why: "it resolves to no file" } : fileAt(root, resolved, "it");
};

const packageEntry = (
  root: string,
  packages: Packages,
  from: string,
  specifier: string,
  name: string,
): Followed => {
  const target = packages.packageNamed(name, packages.packageOfPath(from));
  if (target === undefined)
    return { why: `${name} names no package in the layer table of scripts/check-deps.ts` };
  const manifest = `${target.root}/package.json`;
  if (!existsSync(join(root, manifest))) return { why: `${manifest} does not exist` };
  const subpath = `.${specifier.slice(name.length)}`;
  const files = packages.publishedBy(target.root).entries.get(subpath) ?? [];
  if (files.length === 0)
    return { why: `subpath ${subpath} is not defined by "exports" in ${manifest}` };
  const outside = files.find((file) => !inRepo(file));
  if (outside !== undefined)
    return { why: `its exports target ${outside} is outside the repository` };
  const missing = files.find((file) => !existsSync(join(root, file)));
  if (missing !== undefined) return { why: `its exports target ${missing} does not exist` };
  const paths: string[] = [];
  for (const file of files) {
    const entry = fileAt(root, join(root, file), `its exports target ${file}`);
    if ("why" in entry) return entry;
    paths.push(...entry.paths);
  }
  return { paths };
};

const followed = (root: string, packages: Packages, from: string, specifier: string): Followed => {
  const name = picoName(specifier);
  if (name !== undefined) return packageEntry(root, packages, from, specifier, name);
  return localFile(root, from, specifier);
};

// A test's own file plus every helper under a test/ dir it reaches through relative imports.
const closure = (root: string, test: string, read: Reader): ReadonlyMap<string, Source> => {
  const seen = new Map<string, Source>();
  const visit = (path: string): void => {
    if (seen.has(path)) return;
    const source = read(path, "test");
    seen.set(path, source);
    for (const specifier of source.imports) {
      const target = localFile(root, path, specifier);
      const helpers = "paths" in target ? target.paths : [];
      for (const helper of helpers) if (helperDir.test(helper)) visit(helper);
    }
  };
  visit(test);
  return seen;
};

const modules = (
  root: string,
  packages: Packages,
  own: ReadonlyMap<string, Source>,
  read: Reader,
): { readonly sources: readonly Source[]; readonly unfollowed: readonly Unfollowed[] } => {
  const seen = new Map<string, Source>();
  const unfollowed: Unfollowed[] = [];
  const visit = (from: Source): void => {
    for (const specifier of from.imports) {
      const target = followed(root, packages, from.path, specifier);
      if ("why" in target) {
        unfollowed.push({ from: from.path, specifier, why: target.why });
        continue;
      }
      for (const path of target.paths) {
        if (own.has(path) || seen.has(path)) continue;
        const next = read(path, "module");
        seen.set(path, next);
        visit(next);
      }
    }
  };
  for (const source of own.values()) visit(source);
  return { sources: [...seen.values()], unfollowed };
};

const moveOut = (own: ReadonlyMap<string, Source>, signal: Signal, start: string): string =>
  own.has(signal.where)
    ? ""
    : ` If the test never runs that code, move the code it uses out of ${signal.where} into its own module that starts no ${start} (one concept per file, AGENTS.md "Code layout").`;

export const checkTestTiers = (
  root: string,
  files: readonly string[],
  declaration: Declaration,
): readonly string[] => {
  const { problems: declared, medium } = checkDeclaration(files, declaration);
  const problems = [...declared];
  const tests = files.filter((path) => testFile.test(path));
  const read = sourceReader(root);
  const realRoot = realpathSync(root);
  const packages = workspacePackages(realRoot);
  const unfollowed = new Map<string, string>();
  for (const test of tests) {
    const own = closure(realRoot, test, read);
    const sources = [...own.values()];
    const reach = modules(realRoot, packages, own, read);
    for (const { from, specifier, why } of reach.unfollowed)
      unfollowed.set(
        `${from} ${specifier}`,
        `${from} imports ${specifier}, which the tier check cannot follow to a file: ${why}. Fix the import, or the exports of the package it names.`,
      );
    const reached = [...sources, ...reach.sources];
    const browser = firstSignal(reached, browserUse);
    if (browser !== undefined && !largeFile.test(test)) {
      const large = test.replace(/\.test\.(tsx?)$/u, ".large.test.$1");
      problems.push(
        `${test} starts a browser or Electron (${describeSignal(test, browser)}): rename it to ${large}, which only a large command in ${declarationFile} runs. See AGENTS.md "Tests".${moveOut(own, browser, "browser")}`,
      );
      continue;
    }
    if (largeFile.test(test)) continue;
    const spawn = firstSignal(reached, spawnUse);
    if (spawn !== undefined && !medium.has(test)) {
      problems.push(
        `${test} spawns a process (${describeSignal(test, spawn)}): add it to a [tests] entry of the ${suiteCommand} command in ${declarationFile}, under a component whose globs are the code it spawns. See AGENTS.md "Tests".${moveOut(own, spawn, "process")}`,
      );
      continue;
    }
    if (medium.has(test)) continue;
    const time = firstSignal(sources, realTimeUse) ?? effectWait(test, sources);
    if (time !== undefined)
      problems.push(
        `${test} is a small test that runs on the real clock (${describeSignal(test, time)}): run it under TestClock with it.effect from @effect/vitest. See docs/design.md section 21.`,
      );
  }
  return [...problems, ...unfollowed.values()];
};

if (import.meta.main) {
  const root = join(import.meta.dirname, "..");
  const listed = spawnSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { cwd: root, encoding: "utf8" },
  );
  if (listed.status !== 0) {
    console.error(`check-test-tiers: git ls-files failed: ${listed.stderr}`);
    process.exit(2);
  }
  const files = listed.stdout
    .split("\0")
    .filter((path) => path !== "" && existsSync(join(root, path)));
  const declaration = (() => {
    try {
      return readDeclaration(root);
    } catch (error) {
      console.error(
        `${declarationFile}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return process.exit(1);
    }
  })();
  const problems = checkTestTiers(root, files, declaration);
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exit(1);
}
