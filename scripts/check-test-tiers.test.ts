import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

const tree = (files: Record<string, string>) => {
  const root = mkdtempSync(join(tmpdir(), "check-test-tiers-"));
  roots.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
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
  `${test} spawns a process (${what}): add it to a [tests] entry of the test:all command in .shipyard/tests.toml, under a component whose globs are the code it spawns. See AGENTS.md "Tests".${reached === undefined ? "" : ` If the test never runs that code, move the code it uses out of ${reached} into its own module that starts no process (one concept per file, AGENTS.md "Code layout").`}`;

it("passes plain tests, large browser tests and registered spawning tests", () => {
  const check = tree({
    "apps/a/src/plain.test.ts": plain,
    "apps/a/src/page.large.test.ts": `import * as Browser from "@pico/plugin-browser";\n`,
    "scripts/cli.test.ts": spawning,
    "scripts/cli.ts": "",
  });
  expect(
    check(medium({ cli: { tests: ["scripts/cli.test.ts"], globs: ["scripts/cli.ts"] } })),
  ).toEqual([]);
});

it("follows relative imports into helpers under a test/ dir and into repo modules", () => {
  const check = tree({
    "apps/a/test/page.test.ts": `import { open } from "./harness.ts";\n`,
    "apps/a/test/harness.ts": `export { open } from "./browser-harness.ts";\n`,
    "apps/a/test/browser-harness.ts": `import * as Browser from "@pico/plugin-browser";\nexport const open = 1;\n`,
    "apps/a/test/cli.test.ts": `import { run } from "./run.ts";\n`,
    "apps/a/test/run.ts": `export const run = () => Bun.spawn(["true"]);\n`,
    "apps/a/src/product.test.ts": `import { run } from "./product.ts";\n`,
    "apps/a/src/product.ts": `export const run = () => Bun.spawn(["true"]);\n`,
  });
  expect(check()).toEqual([
    expect.stringMatching(
      /^apps\/a\/test\/page\.test\.ts starts a browser or Electron \(imports @pico\/plugin-browser in apps\/a\/test\/browser-harness\.ts\)/u,
    ),
    unregistered("apps/a/test/cli.test.ts", "uses Bun.spawn in apps/a/test/run.ts"),
    unregistered(
      "apps/a/src/product.test.ts",
      "uses Bun.spawn in apps/a/src/product.ts",
      "apps/a/src/product.ts",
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
    `packages/a/src/page.test.ts starts a browser or Electron (imports playwright in packages/a/src/browser.ts): rename it to packages/a/src/page.large.test.ts, which only a large command in .shipyard/tests.toml runs. See AGENTS.md "Tests". If the test never runs that code, move the code it uses out of packages/a/src/browser.ts into its own module that starts no browser (one concept per file, AGENTS.md "Code layout").`,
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

it("reads only code, not the JSON or other files a test or a reached module imports", () => {
  const check = tree({
    "packages/a/src/config.test.ts": `import { value } from "./config.ts";\nimport fixture from "../test/fixture.json";\n`,
    "packages/a/test/fixture.json": `{"value":1}\n`,
    "packages/a/src/config.ts": `import data from "./data.json";\nimport "./style.css";\nexport const value = data.value;\n`,
    "packages/a/src/data.json": `{"value":1}\n`,
    "packages/a/src/style.css": `body { color: red; }\n`,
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
    "apps/a/test/page.test.ts": `import { open } from "${specifier}";\n`,
    "apps/a/test/browser-harness.ts": `import * as Browser from "@pico/plugin-browser";\nexport const open = 1;\n`,
    "apps/a/test/cli.test.ts": `import { run } from "${specifier.replace("browser-harness", "run")}";\n`,
    "apps/a/test/run.ts": `export const run = () => Bun.spawn(["true"]);\n`,
  });
  expect(check()).toEqual([
    expect.stringMatching(
      /^apps\/a\/test\/page\.test\.ts starts a browser or Electron \(imports @pico\/plugin-browser in apps\/a\/test\/browser-harness\.ts\)/u,
    ),
    unregistered("apps/a/test/cli.test.ts", "uses Bun.spawn in apps/a/test/run.ts"),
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
