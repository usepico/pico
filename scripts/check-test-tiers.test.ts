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

const unregistered = (test: string, what: string) =>
  `${test} spawns a process (${what}): add it to a [tests] entry of the test:all command in .shipyard/tests.toml, under a component whose globs are the code it spawns. See AGENTS.md "Tests".`;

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

it("follows relative imports into helpers under a test/ dir, but not into src", () => {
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
  ]);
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
