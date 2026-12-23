import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { checkTestTiers } from "../check-test-tiers.ts";
import { type Declaration, readDeclaration } from "./test-declaration.ts";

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

it("fails a declaration that names a missing or large test, selects one from two components, or has a glob that matches nothing", () => {
  const check = tree({
    "scripts/cli.test.ts": spawning,
    "plugins/a/src/page.large.test.ts": plain,
  });
  expect(
    check({
      components: {
        cli: ["scripts/*.ts"],
        tool: ["tool/**"],
        app: {
          type: "and",
          rules: [
            { type: "glob", pattern: "plugins/a/**" },
            { type: "not", rule: { type: "glob", pattern: "plugins/browser/**" } },
          ],
        },
      },
      tests: {
        "*": ["test:all"],
        cli: ["test:all scripts/cli.test.ts scripts/gone.test.ts"],
        tool: ["test:all scripts/cli.test.ts plugins/a/src/page.large.test.ts"],
      },
    }),
  ).toEqual([
    ".shipyard/tests.toml: medium test scripts/gone.test.ts of component cli is not a test file in the repo",
    ".shipyard/tests.toml: plugins/a/src/page.large.test.ts of component tool is large, so it cannot be medium too",
    ".shipyard/tests.toml: scripts/cli.test.ts is selected by 2 components (cli, tool); a medium test belongs to one",
    ".shipyard/tests.toml: glob tool/** of component tool matches no file",
    ".shipyard/tests.toml: glob plugins/browser/** of component app matches no file",
  ]);
});

const writeDeclaration = (text: string) => {
  const root = mkdtempSync(join(tmpdir(), "check-test-tiers-"));
  roots.push(root);
  mkdirSync(join(root, ".shipyard"));
  writeFileSync(join(root, ".shipyard", "tests.toml"), text);
  return root;
};

it("reads the keys of .shipyard/tests.toml it checks and leaves the rest to shipyard", () => {
  const root = writeDeclaration(`version = 1
[[setup]]
run = ["bun", "--version"]
key = true
[commands]
"test:all" = ["bun", "run", "test:all"]
[components]
cli = ["cli.ts"]
app = { type = "not", rule = { type = "glob", pattern = "cli.ts" } }
[tests]
"*" = ["test:all"]
cli = ["test:all cli.test.ts"]
[groups]
pr = { type = "touched" }
merge = { type = "group", name = "pr" }
ci = { type = "whole" }
`);
  expect(readDeclaration(root)).toEqual({
    components: {
      cli: ["cli.ts"],
      app: { type: "not", rule: { type: "glob", pattern: "cli.ts" } },
    },
    tests: { "*": ["test:all"], cli: ["test:all cli.test.ts"] },
  });
});

it.each([
  [
    "a component that is not a glob list or rule",
    `[components]\ncli = "cli.ts"\n`,
    '["components"]["cli"]',
  ],
  [
    "a [tests] entry that is not a list",
    `[tests]\ncli = "test:all cli.test.ts"\n`,
    '["tests"]["cli"]',
  ],
])("rejects a .shipyard/tests.toml with %s", (_, text, at) => {
  expect(() => readDeclaration(writeDeclaration(text))).toThrow(`at ${at}`);
});
