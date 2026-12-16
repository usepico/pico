import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { checkTestTiers } from "./check-test-tiers.ts";
import { type Declaration } from "./test-declaration.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const spawning = `import { it } from "vitest";\nit("runs", () => { Bun.spawnSync(["true"]); });\n`;
const plain = `import { it } from "vitest";\nit("adds", () => {});\n`;

const declaration = (parts: Partial<Declaration> = {}): Declaration => ({
  components: {},
  tests: { "*": ["test:all"] },
  ...parts,
});

const scratchDir = (files: Record<string, string>): string => {
  const root = mkdtempSync(join(tmpdir(), "check-test-tiers-"));
  roots.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
};

const tree = (files: Record<string, string>, links: Record<string, string> = {}) => {
  const root = scratchDir(files);
  for (const [path, target] of Object.entries(links)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    symlinkSync(target, join(root, path));
  }
  return (parts: Partial<Declaration> = {}) =>
    checkTestTiers(root, Object.keys(files), declaration(parts));
};

const medium = (
  items: Record<string, { readonly tests: readonly string[]; readonly globs: readonly string[] }>,
): Partial<Declaration> => ({
  components: Object.fromEntries(Object.entries(items).map(([name, { globs }]) => [name, globs])),
  tests: {
    "*": ["test:all"],
    ...Object.fromEntries(
      Object.entries(items).map(([name, { tests }]) => [name, [`test:all ${tests.join(" ")}`]]),
    ),
  },
});

const unregistered = (test: string, what: string, reached?: string) =>
  `${test} spawns a process (${what}): add it to a [tests] entry of the test:all command in .shipyard/tests.toml, under a component whose globs are the code it spawns. See AGENTS.md "Tests".${reached === undefined ? "" : ` If the test never runs that code, move the code it uses out of ${reached} into its own module that starts no process (one concept per file).`}`;

const unfollowed = (from: string, specifier: string, why: string) =>
  `${from} imports ${specifier}, which the tier check cannot follow to a file: ${why}. Fix the import, or the exports of the package it names.`;

const manifest = (name: string, exports: Readonly<Record<string, string>>) =>
  `${JSON.stringify({ name, exports })}\n`;

const browserPlugin = {
  "plugins/browser/package.json": manifest("@usepico/browser", {
    ".": "./src/index.ts",
    "./api": "./src/api.ts",
  }),
  "plugins/browser/src/index.ts": "export {};\n",
  "plugins/browser/src/api.ts": "export {};\n",
};

it("passes plain tests, large browser tests and registered spawning tests", () => {
  const check = tree({
    "plugins/a/src/plain.test.ts": plain,
    "plugins/a/src/page.large.test.ts": `import * as Browser from "@usepico/browser";\n`,
    ...browserPlugin,
    "scripts/cli.test.ts": spawning,
    "scripts/cli.ts": "",
  });
  expect(
    check(medium({ cli: { tests: ["scripts/cli.test.ts"], globs: ["scripts/cli.ts"] } })),
  ).toEqual([]);
});

it("follows relative imports into helpers under a test/ dir and into repo modules", () => {
  const check = tree({
    "plugins/a/test/page.test.ts": `import { open } from "./harness.ts";\n`,
    "plugins/a/test/harness.ts": `export { open } from "./browser-harness.ts";\n`,
    "plugins/a/test/browser-harness.ts": `import * as Browser from "@usepico/browser";\nexport const open = 1;\n`,
    ...browserPlugin,
    "plugins/a/test/cli.test.ts": `import { run } from "./run.ts";\n`,
    "plugins/a/test/run.ts": `export const run = () => Bun.spawn(["true"]);\n`,
    "plugins/a/src/product.test.ts": `import { run } from "./product.ts";\n`,
    "plugins/a/src/product.ts": `export const run = () => Bun.spawn(["true"]);\n`,
  });
  expect(check()).toEqual([
    expect.stringMatching(
      /^plugins\/a\/test\/page\.test\.ts starts a browser or Electron \(imports @usepico\/browser in plugins\/a\/test\/browser-harness\.ts\)/u,
    ),
    unregistered("plugins/a/test/cli.test.ts", "uses Bun.spawn in plugins/a/test/run.ts"),
    unregistered(
      "plugins/a/src/product.test.ts",
      "uses Bun.spawn in plugins/a/src/product.ts",
      "plugins/a/src/product.ts",
    ),
  ]);
});

it("follows a repo module's imports to the module that starts a process or a browser", () => {
  const check = tree({
    "packages/a/src/run.test.ts": `import { run } from "./run.ts";\n`,
    "packages/a/src/run.ts": `export { run } from "./spawn.ts";\n`,
    "packages/a/src/spawn.ts": `import { spawn } from "node:child_process";\nexport const run = () => spawn("true");\n`,
    "packages/a/src/page.test.ts": `import { open } from "./page.ts";\n`,
    "packages/a/src/page.ts": `import { open as launch } from "./browser.ts";\nexport const open = () => launch();\n`,
    "packages/a/src/browser.ts": `import { chromium } from "playwright";\nexport const open = () => chromium.launch();\n`,
  });
  expect(check()).toEqual([
    unregistered(
      "packages/a/src/run.test.ts",
      "imports node:child_process in packages/a/src/spawn.ts",
      "packages/a/src/spawn.ts",
    ),
    `packages/a/src/page.test.ts starts a browser or Electron (imports playwright in packages/a/src/browser.ts): rename it to packages/a/src/page.large.test.ts, which only a large command in .shipyard/tests.toml runs. See AGENTS.md "Tests". If the test never runs that code, move the code it uses out of packages/a/src/browser.ts into its own module that starts no browser (one concept per file).`,
  ]);
});

it("skips a reached module's import.meta.main block and the package imports only that block uses", () => {
  const check = tree({
    "scripts/cli.test.ts": `import { parse } from "./cli.ts";\n`,
    "scripts/cli.ts": [
      `import { spawnSync } from "node:child_process";`,
      `import { chromium } from "playwright";`,
      `export const parse = (args: readonly string[]) => args;`,
      `if (import.meta.main) {`,
      `  spawnSync("git", ["status"]);`,
      `  await chromium.launch();`,
      `  Bun.spawn(["true"]);`,
      `}`,
    ].join("\n"),
  });
  expect(check()).toEqual([]);
});

it("follows a side-effect import that a reached module writes", () => {
  const check = tree({
    "scripts/setup.test.ts": `import { ready } from "./setup.ts";\n`,
    "scripts/setup.ts": `import "./init.ts";\nexport const ready = true;\n`,
    "scripts/init.ts": `Bun.spawnSync(["true"]);\n`,
    "scripts/boot.test.ts": `import { ready } from "./boot.ts";\n`,
    "scripts/boot.ts": `import "node:child_process";\nexport const ready = true;\n`,
  });
  expect(check()).toEqual([
    unregistered(
      "scripts/setup.test.ts",
      "uses Bun.spawnSync in scripts/init.ts",
      "scripts/init.ts",
    ),
    unregistered(
      "scripts/boot.test.ts",
      "imports node:child_process in scripts/boot.ts",
      "scripts/boot.ts",
    ),
  ]);
});

it("follows every relative import a reached module evaluates, used or not, but not an import type", () => {
  const check = tree({
    "scripts/cli.test.ts": `import { parse } from "./cli.ts";\n`,
    "scripts/cli.ts": `import { init } from "./init.ts";\nexport const parse = (args: readonly string[]) => args;\nif (import.meta.main) init();\n`,
    "scripts/init.ts": `Bun.spawnSync(["true"]);\nexport const init = () => 1;\n`,
    "scripts/unused.test.ts": `import { area } from "./unused.ts";\n`,
    "scripts/unused.ts": `import { start } from "./start.ts";\nexport const area = 1;\n`,
    "scripts/start.ts": `export const start = Bun.spawnSync(["true"]);\n`,
    "scripts/typed.test.ts": `import { area } from "./typed.ts";\n`,
    "scripts/typed.ts": `import { type Shape } from "./shape.ts";\nexport const area = (shape: Shape) => shape;\n`,
    "scripts/shape.ts": `Bun.spawnSync(["true"]);\nexport type Shape = number;\n`,
    "scripts/types.test.ts": `import { area } from "./types.ts";\n`,
    "scripts/types.ts": `import type { Shape } from "./shape.ts";\nexport type { Shape } from "./shape.ts";\nexport type * from "./shape.ts";\nexport const area = (shape: Shape) => shape;\n`,
  });
  expect(check()).toEqual([
    unregistered("scripts/cli.test.ts", "uses Bun.spawnSync in scripts/init.ts", "scripts/init.ts"),
    unregistered(
      "scripts/unused.test.ts",
      "uses Bun.spawnSync in scripts/start.ts",
      "scripts/start.ts",
    ),
    unregistered(
      "scripts/typed.test.ts",
      "uses Bun.spawnSync in scripts/shape.ts",
      "scripts/shape.ts",
    ),
  ]);
});

const core = {
  "packages/kernel/package.json": manifest("@usepico/kernel", { ".": "./src/index.ts" }),
  "packages/kernel/src/index.ts": `export { run } from "./run.ts";\nexport const one = 1;\n`,
  "packages/kernel/src/run.ts": `export const run = () => Bun.spawnSync(["true"]);\n`,
};

it("follows a @usepico package import through the exports of the package it names, and leaves a third-party package unfollowed", () => {
  const check = tree({
    ...core,
    "packages/kernel/src/run.test.ts": `import { run } from "@usepico/kernel";\n`,
    "plugins/a/src/run.test.ts": `import { run } from "@usepico/kernel";\n`,
    "plugins/demo/package.json": manifest("@usepico/demo", { "./api": "./src/api.ts" }),
    "plugins/demo/src/api.ts": `import { spawn } from "node:child_process";\nexport const open = () => spawn("true");\n`,
    "plugins/other/src/open.test.ts": `import { open } from "@usepico/demo/api";\n`,
    "plugins/d/package.json": manifest("@usepico/d", { ".": "./src/main.ts" }),
    "plugins/d/src/main.ts": `export const start = () => Bun.spawn(["true"]);\n`,
    "plugins/d/src/main.test.ts": `import { start } from "@usepico/d";\n`,
    "node_modules/spawner/package.json": `{ "name": "spawner", "type": "module", "exports": "./index.js" }\n`,
    "node_modules/spawner/index.js": `import { spawnSync } from "node:child_process";\nexport const go = () => spawnSync("true");\n`,
    "plugins/a/src/third.test.ts": `import { go } from "spawner";\n`,
  });
  expect(check()).toEqual([
    unregistered(
      "packages/kernel/src/run.test.ts",
      "uses Bun.spawnSync in packages/kernel/src/run.ts",
      "packages/kernel/src/run.ts",
    ),
    unregistered(
      "plugins/a/src/run.test.ts",
      "uses Bun.spawnSync in packages/kernel/src/run.ts",
      "packages/kernel/src/run.ts",
    ),
    unregistered(
      "plugins/other/src/open.test.ts",
      "imports node:child_process in plugins/demo/src/api.ts",
      "plugins/demo/src/api.ts",
    ),
    unregistered(
      "plugins/d/src/main.test.ts",
      "uses Bun.spawn in plugins/d/src/main.ts",
      "plugins/d/src/main.ts",
    ),
  ]);
});

it("follows every @usepico package import a reached module evaluates, used or not, but not an import type", () => {
  const check = tree({
    ...core,
    "scripts/main.test.ts": `import { parse } from "./main.ts";\n`,
    "scripts/main.ts": `import { run } from "@usepico/kernel";\nexport const parse = (args: readonly string[]) => args;\nif (import.meta.main) run();\n`,
    "scripts/unused.test.ts": `import { area } from "./unused.ts";\n`,
    "scripts/unused.ts": `import { one } from "@usepico/kernel";\nexport const area = 1;\n`,
    "scripts/typed.test.ts": `import { area } from "./typed.ts";\n`,
    "scripts/typed.ts": `import type { run } from "@usepico/kernel";\nexport type Run = typeof run;\nexport const area = 1;\n`,
  });
  expect(check()).toEqual([
    unregistered(
      "scripts/main.test.ts",
      "uses Bun.spawnSync in packages/kernel/src/run.ts",
      "packages/kernel/src/run.ts",
    ),
    unregistered(
      "scripts/unused.test.ts",
      "uses Bun.spawnSync in packages/kernel/src/run.ts",
      "packages/kernel/src/run.ts",
    ),
  ]);
});

it("reports each @usepico package import it cannot follow to a file once, with the file that imports it and why", () => {
  const check = tree({
    ...core,
    "plugins/gone/package.json": manifest("@usepico/gone", { ".": "./src/index.ts" }),
    "plugins/a/src/a.test.ts": [
      `import { x } from "@usepico/nope";`,
      `import { y } from "@usepico/kernel/missing";`,
      `import { z } from "@usepico/gone";`,
      `import { w } from "@usepico/host";`,
      `import { v } from "./shared.ts";`,
    ].join("\n"),
    "plugins/a/src/b.test.ts": `import { v } from "./shared.ts";\n`,
    "plugins/a/src/shared.ts": `export { v } from "@usepico/nope/deep";\n`,
  });
  expect(check()).toEqual([
    unfollowed(
      "plugins/a/src/a.test.ts",
      "@usepico/nope",
      "@usepico/nope names no package in the layer table of scripts/check-deps.ts",
    ),
    unfollowed(
      "plugins/a/src/a.test.ts",
      "@usepico/kernel/missing",
      'subpath ./missing is not defined by "exports" in packages/kernel/package.json',
    ),
    unfollowed(
      "plugins/a/src/a.test.ts",
      "@usepico/gone",
      "its exports target plugins/gone/src/index.ts does not exist",
    ),
    unfollowed(
      "plugins/a/src/a.test.ts",
      "@usepico/host",
      "packages/host/package.json does not exist",
    ),
    unfollowed(
      "plugins/a/src/shared.ts",
      "@usepico/nope/deep",
      "@usepico/nope names no package in the layer table of scripts/check-deps.ts",
    ),
  ]);
});

it("follows an import to a test file that a package exports or a reached module imports, and reports an exports target outside the repository", () => {
  const check = tree({
    "packages/kernel/package.json": manifest("@usepico/kernel", {
      ".": "./src/index.ts",
      "./qa": "./src/qa.large.test.ts",
      "./far": "../../../far.ts",
    }),
    "packages/kernel/src/index.ts": `export { qaRun } from "./qa.large.test.ts";\n`,
    "packages/kernel/src/qa.large.test.ts": `export const qaRun = () => Bun.spawnSync(["true"]);\n`,
    "packages/sqlite/src/entry.test.ts": `import { qaRun } from "@usepico/kernel/qa";\n`,
    "packages/sqlite/src/main.test.ts": `import { qaRun } from "@usepico/kernel";\n`,
    "packages/sqlite/src/far.test.ts": `import { far } from "@usepico/kernel/far";\n`,
  });
  const reached = "packages/kernel/src/qa.large.test.ts";
  expect(check()).toEqual([
    unregistered("packages/sqlite/src/entry.test.ts", `uses Bun.spawnSync in ${reached}`, reached),
    unregistered("packages/sqlite/src/main.test.ts", `uses Bun.spawnSync in ${reached}`, reached),
    unfollowed(
      "packages/sqlite/src/far.test.ts",
      "@usepico/kernel/far",
      "its exports target ../far.ts is outside the repository",
    ),
  ]);
});

it("follows an extensionless file that an exports target or a relative import names", () => {
  const check = tree({
    "packages/kernel/package.json": manifest("@usepico/kernel", { "./runner": "./src/runner" }),
    "packages/kernel/src/runner": `export const run = () => Bun.spawnSync(["true"]);\n`,
    "packages/sqlite/src/entry.test.ts": `import { run } from "@usepico/kernel/runner";\n`,
    "packages/kernel/src/local.test.ts": `import { run } from "./runner";\n`,
  });
  const reached = "packages/kernel/src/runner";
  expect(check()).toEqual([
    unregistered("packages/sqlite/src/entry.test.ts", `uses Bun.spawnSync in ${reached}`, reached),
    unregistered("packages/kernel/src/local.test.ts", `uses Bun.spawnSync in ${reached}`, reached),
  ]);
});

it("reports an exports target or a relative import that a symlink resolves outside the repository", () => {
  const outside = realpathSync(
    scratchDir({
      "index.ts": `export { run } from "./spawner.ts";\n`,
      "spawner.ts": `export const run = () => Bun.spawnSync(["true"]);\n`,
    }),
  );
  const check = tree(
    {
      "packages/kernel/package.json": manifest("@usepico/kernel", { "./link": "./src/link.ts" }),
      "packages/sqlite/src/entry.test.ts": `import { run } from "@usepico/kernel/link";\n`,
      "packages/kernel/src/local.test.ts": `import { run } from "./link.ts";\n`,
    },
    { "packages/kernel/src/link.ts": join(outside, "index.ts") },
  );
  expect(check()).toEqual([
    unfollowed(
      "packages/sqlite/src/entry.test.ts",
      "@usepico/kernel/link",
      `its exports target packages/kernel/src/link.ts resolves to ${outside}/index.ts, outside the repository`,
    ),
    unfollowed(
      "packages/kernel/src/local.test.ts",
      "./link.ts",
      `it resolves to ${outside}/index.ts, outside the repository`,
    ),
  ]);
});

it("reports a relative import that resolves to no file, and an import or exports target with an unknown file extension", () => {
  const check = tree({
    "packages/kernel/package.json": manifest("@usepico/kernel", { "./native": "./src/addon.node" }),
    "packages/kernel/src/addon.node": "binary\n",
    "packages/sqlite/src/native.test.ts": `import addon from "@usepico/kernel/native";\n`,
    "packages/sqlite/src/gone.test.ts": `import { gone } from "./gone.ts";\n`,
    "packages/sqlite/src/page.test.ts": `import page from "./page.html";\n`,
    "packages/sqlite/src/page.html": "<p></p>\n",
  });
  expect(check()).toEqual([
    unfollowed(
      "packages/sqlite/src/native.test.ts",
      "@usepico/kernel/native",
      'unknown file extension ".node" for packages/kernel/src/addon.node',
    ),
    unfollowed("packages/sqlite/src/gone.test.ts", "./gone.ts", "it resolves to no file"),
    unfollowed(
      "packages/sqlite/src/page.test.ts",
      "./page.html",
      'unknown file extension ".html" for packages/sqlite/src/page.html',
    ),
  ]);
});

it("counts a live import or re-export of a package that the main block also imports", () => {
  const check = tree({
    "scripts/load.test.ts": `import { load } from "./load.ts";\n`,
    "scripts/load.ts": `import { spawnSync } from "node:child_process";\nexport const load = () => import("node:child_process");\nif (import.meta.main) spawnSync("true");\n`,
    "scripts/relay.test.ts": `import { spawn } from "./relay.ts";\n`,
    "scripts/relay.ts": `import { spawnSync } from "node:child_process";\nexport { spawn } from "node:child_process";\nif (import.meta.main) spawnSync("true");\n`,
  });
  expect(check()).toEqual([
    unregistered(
      "scripts/load.test.ts",
      "imports node:child_process in scripts/load.ts",
      "scripts/load.ts",
    ),
    unregistered(
      "scripts/relay.test.ts",
      "imports node:child_process in scripts/relay.ts",
      "scripts/relay.ts",
    ),
  ]);
});

it("reads only code, not the JSON or CSS a test or a reached module imports", () => {
  const check = tree({
    "packages/a/src/config.test.ts": `import { value } from "./config.ts";\nimport fixture from "../test/fixture.json";\n`,
    "packages/a/test/fixture.json": `{"value":1}\n`,
    "packages/a/src/config.ts": `import data from "./data.json";\nimport shared from "@usepico/kernel/data";\nimport "./style.css";\nexport const value = data.value + shared.value;\n`,
    "packages/a/src/data.json": `{"value":1}\n`,
    "packages/a/src/style.css": `body { color: red; }\n`,
    "packages/kernel/package.json": manifest("@usepico/kernel", { "./data": "./src/data.json" }),
    "packages/kernel/src/data.json": `{"value":1}\n`,
  });
  expect(check()).toEqual([]);
});

it("reads a .md file that a test or a reached module imports as text as no code", () => {
  const check = tree({
    "plugins/a/src/prompt.test.ts": `import { prompt } from "./prompt.ts";\nimport text from "./prompt.md" with { type: "text" };\n`,
    "plugins/a/src/prompt.ts": `import text from "./prompt.md" with { type: "text" };\nexport const prompt = text;\n`,
    "plugins/a/src/prompt.md": `Bun.spawn(["true"]) is how a process starts.\n`,
  });
  expect(check()).toEqual([]);
});

it("counts only code in a reached module, not names in strings, templates, regexes or comments", () => {
  const check = tree({
    "scripts/rules.test.ts": `import { rules } from "./rules.ts";\n`,
    "scripts/rules.ts": [
      `// Bun.spawn(["true"]) and import { spawn } from "node:child_process"`,
      `const modules = new Set(["node:child_process", "playwright"]);`,
      `const markers = { "Bun.spawn": "__tiers_spawn__", Bun: "__tiers_bun__" };`,
      `const value = /__tiers_bun__(?!\\s*\\.)/u;`,
      "const shell = `__tiers_shell__ ${modules.size}`;",
      "const snippet = `",
      `import { spawn } from "bun";`,
      "`;",
      `export const rules = [modules, markers, value, shell, snippet];`,
    ].join("\n"),
    "scripts/launcher.test.ts": `import { run } from "./launcher.ts";\n`,
    "scripts/launcher.ts": [
      `import { spawn } from "node:child_process";`,
      `export const usage = 'spawn("chromium")';`,
      "export const pattern = /spawn`chromium`/u;",
      `export const run = () => spawn("true");`,
    ].join("\n"),
  });
  expect(
    check(
      medium({ launcher: { tests: ["scripts/launcher.test.ts"], globs: ["scripts/launcher.ts"] } }),
    ),
  ).toEqual([]);
});

it.each([
  ["a .js specifier", "./browser-harness.js"],
  ["an extensionless specifier", "./browser-harness"],
])("follows a helper import written as %s to its .ts file", (_, specifier) => {
  const check = tree({
    "plugins/a/test/page.test.ts": `import { open } from "${specifier}";\n`,
    "plugins/a/test/browser-harness.ts": `import * as Browser from "@usepico/browser";\nexport const open = 1;\n`,
    ...browserPlugin,
    "plugins/a/test/cli.test.ts": `import { run } from "${specifier.replace("browser-harness", "run")}";\n`,
    "plugins/a/test/run.ts": `export const run = () => Bun.spawn(["true"]);\n`,
  });
  expect(check()).toEqual([
    expect.stringMatching(
      /^plugins\/a\/test\/page\.test\.ts starts a browser or Electron \(imports @usepico\/browser in plugins\/a\/test\/browser-harness\.ts\)/u,
    ),
    unregistered("plugins/a/test/cli.test.ts", "uses Bun.spawn in plugins/a/test/run.ts"),
  ]);
});

it("fails a spawning test that only the * component or another command selects", () => {
  const check = tree({ "scripts/cli.test.ts": spawning, "scripts/cli.ts": "" });
  expect(
    check({
      components: { cli: ["scripts/cli.ts"] },
      tests: {
        "*": ["test:all scripts/cli.test.ts"],
        cli: ["lint scripts/cli.test.ts"],
      },
    }),
  ).toEqual([unregistered("scripts/cli.test.ts", "uses Bun.spawnSync")]);
});
