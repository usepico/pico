import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import * as Schema from "effect/Schema";
import { afterEach, expect, it } from "vitest";

const repo = join(import.meta.dirname, "..");
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const Export = Schema.Struct({ name: Schema.String, line: Schema.Int });
const Report = Schema.fromJsonString(
  Schema.Struct({
    issues: Schema.Array(
      Schema.Struct({
        file: Schema.String,
        files: Schema.Array(Schema.Struct({ name: Schema.String })),
        exports: Schema.Array(Export),
        types: Schema.Array(Export),
      }),
    ),
  }),
);

const packages = {
  "package.json": `{ "workspaces": ["packages/*", "plugins/*"], "devDependencies": { "vitest": "*" } }`,
  "vitest.config.ts": `export default { test: { include: ["**/*.test.{ts,tsx}"] } };\n`,
  "packages/clock/package.json": `{ "name": "@usepico/clock", "exports": { ".": "./src/index.ts" } }`,
  "packages/clock/src/index.ts": `export const now = () => 0;\n`,
  "plugins/todo/package.json": `{ "name": "@usepico/todo", "exports": { ".": "./src/index.ts", "./api": "./src/api.ts" } }`,
  "plugins/todo/src/index.ts": `import { type Todo, first } from "./store.ts";\nexport const todo: Todo = first;\n`,
  "plugins/todo/src/api.ts": `export const TodoApi = "todo";\nexport type TodoId = string;\n`,
  "plugins/todo/src/store.ts": `export type Todo = string;\nexport const first: Todo = "first";\n`,
};

// Runs knip with the repo's knip.json over the given files beside the two packages above, and returns
// its exit code and one "<file>" line per unused file and "<file>:<line> <name>" line per unused export.
const lint = (files: Record<string, string>) => {
  const root = mkdtempSync(join(tmpdir(), "knip-rules-"));
  roots.push(root);
  copyFileSync(join(repo, "knip.json"), join(root, "knip.json"));
  for (const [path, text] of Object.entries({ ...packages, ...files })) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const result = Bun.spawnSync(
    [join(repo, "node_modules", ".bin", "knip"), "--reporter", "json", "--no-config-hints"],
    { cwd: root },
  );
  const { issues } = Schema.decodeSync(Report)(result.stdout.toString());
  return {
    exitCode: result.exitCode,
    problems: issues
      .flatMap((issue) => [
        ...issue.files.map(({ name }) => name),
        ...[...issue.exports, ...issue.types].map(
          ({ name, line }) => `${issue.file}:${line} ${name}`,
        ),
      ])
      .toSorted(),
  };
};

it("fails naming each value and type that no other file uses, and passes one that only a test uses or that is in a file of the package's exports", () => {
  expect(
    lint({
      "plugins/todo/src/store.ts": `export type Todo = string;
export const first: Todo = "first";
export const limit = 20;
export type Page = string;
export const forTest = [limit];
`,
      "plugins/todo/src/store.test.ts": `import { forTest } from "./store.ts";\nforTest.at(0);\n`,
    }),
  ).toEqual({
    exitCode: 1,
    problems: ["plugins/todo/src/store.ts:3 limit", "plugins/todo/src/store.ts:4 Page"],
  });
}, 30_000);

it("fails naming each source file that no entry reaches, and passes a type test", () => {
  expect(
    lint({
      "packages/clock/src/cli.ts": `console.log("nothing runs this");\n`,
      "packages/clock/src/orphan.ts": `export const orphan = 1;\n`,
      "packages/clock/test/types/clock.type-test.ts": `import { now } from "../../src/index.ts";\nnow();\n`,
      "plugins/todo/src/cli.ts": `console.log("nothing runs this");\n`,
      "plugins/todo/src/orphan.ts": `import "./helper.ts";\n`,
      "plugins/todo/src/helper.ts": `console.log("only the orphan imports this");\n`,
      "plugins/todo/test/types/todo.type-test.ts": `import { todo } from "../../src/index.ts";\ntodo.at(0);\n`,
    }),
  ).toEqual({
    exitCode: 1,
    problems: [
      "packages/clock/src/cli.ts",
      "packages/clock/src/orphan.ts",
      "plugins/todo/src/cli.ts",
      "plugins/todo/src/helper.ts",
      "plugins/todo/src/orphan.ts",
    ],
  });
}, 30_000);

it("fails naming a file that looks like a test or a server and that nothing runs", () => {
  expect(
    lint({
      "plugins/todo/server.js": `console.log("nothing starts this");\n`,
      "plugins/todo/src/store.spec.ts": `import { first } from "./store.ts";\nfirst.at(0);\n`,
      "plugins/todo/src/store.test.ts": `import { first } from "./store.ts";\nfirst.at(0);\n`,
      "scripts/store.bench.ts": `console.log("vitest bench never runs");\n`,
    }),
  ).toEqual({
    exitCode: 1,
    problems: [
      "plugins/todo/server.js",
      "plugins/todo/src/store.spec.ts",
      "scripts/store.bench.ts",
    ],
  });
}, 30_000);

it("passes a type test, and a file only it imports, in a package that knip.json gives entries of its own", () => {
  expect(
    lint({
      "plugins/automation/package.json": `{ "name": "@usepico/automation", "exports": { ".": "./src/index.ts" } }`,
      "plugins/automation/src/index.ts": `export const automation = [];\n`,
      "plugins/automation/test/host.ts": `console.log("a test runs this");\n`,
      "plugins/automation/src/shape.ts": `export type Shape = string;\n`,
      "plugins/automation/test/types/automation.type-test.ts": `import type { Shape } from "../../src/shape.ts";\nconst shape: Shape = "a";\nshape.at(0);\n`,
    }),
  ).toEqual({ exitCode: 0, problems: [] });
}, 30_000);

it("passes a plugin exported by name and as default, a dependency nothing imports and an import no package.json lists", () => {
  expect(
    lint({
      "plugins/todo/package.json": `{ "name": "@usepico/todo", "exports": { ".": "./src/index.ts", "./api": "./src/api.ts" }, "dependencies": { "unused": "*" } }`,
      "plugins/todo/src/index.ts": `import { first } from "./store.ts";\nimport unlisted from "unlisted";\nexport const todo = [first, unlisted];\nexport default todo;\n`,
      "plugins/todo/src/store.ts": `export const first = "first";\n`,
    }),
  ).toEqual({ exitCode: 0, problems: [] });
}, 30_000);
