import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkDeps } from "../check-deps.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const check = (files: Record<string, string | object>) => {
  const root = mkdtempSync(join(tmpdir(), "check-deps-"));
  roots.push(root);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(
      join(root, path),
      typeof content === "string" ? content : JSON.stringify(content),
    );
  }
  return checkDeps(root, Object.keys(files)).map((violation) =>
    violation.kind === "layer" || violation.kind === "testImport"
      ? {
          kind: violation.kind,
          file: violation.file,
          line: violation.line,
          specifier: violation.specifier,
        }
      : { kind: violation.kind, file: violation.file },
  );
};

const layer = (file: string, line: number, specifier: string) => ({
  kind: "layer",
  file,
  line,
  specifier,
});

const testImport = (file: string, line: number, specifier: string) => ({
  kind: "testImport",
  file,
  line,
  specifier,
});

describe("test imports", () => {
  const kernel = {
    "packages/kernel/package.json": { name: "@usepico/kernel", exports: { ".": "./src/index.ts" } },
    "packages/kernel/src/index.ts": "export {};\n",
    "packages/kernel/src/loop.ts": "export {};\n",
    "packages/kernel-api/package.json": {
      name: "@usepico/kernel-api",
      exports: { ".": "./src/index.ts" },
    },
  };

  it("passes a test that imports exports entries, by name or by a relative path to their file", () => {
    expect(
      check({
        ...kernel,
        "packages/kernel/src/index.test.ts":
          'import { it } from "vitest";\nimport * as Effect from "effect/Effect";\nimport { layer } from "@effect/vitest";\nimport "./index.ts";\nimport "./index.js";\nimport "@usepico/kernel-api";\n',
      }),
    ).toEqual([]);
  });

  it("fails a test that imports a file its package does not export", () => {
    const file = "packages/kernel/src/loop.test.ts";
    expect(
      check({
        ...kernel,
        [file]:
          'import "./loop.ts";\nimport "@usepico/kernel-api/src/context.ts";\nimport type { Hidden } from "./loop.ts";\n',
      }),
    ).toEqual([
      testImport(file, 1, "./loop.ts"),
      testImport(file, 2, "@usepico/kernel-api/src/context.ts"),
      testImport(file, 3, "./loop.ts"),
    ]);
  });

  it("fails a test that imports a package without exports", () => {
    const file = "plugins/title/src/index.test.ts";
    expect(
      check({
        [file]: 'import "@usepico/chat/api";\n',
        "plugins/chat/package.json": { name: "@usepico/chat" },
        "plugins/chat/src/api.ts": "export {};\n",
      }),
    ).toEqual([testImport(file, 1, "@usepico/chat/api")]);
  });

  it("reads exports entries that hold conditions or fallbacks", () => {
    const conditional = {
      "packages/kernel/package.json": {
        name: "@usepico/kernel",
        exports: {
          ".": { types: "./src/index.ts", import: "./src/index.ts" },
          "./testing": [{ import: "./src/testing.ts" }, "./src/testing.ts"],
        },
      },
      "packages/kernel/src/index.ts": "export {};\n",
      "packages/kernel/src/testing.ts": "export {};\n",
      "packages/kernel/src/loop.ts": "export {};\n",
      "packages/kernel-api/package.json": {
        name: "@usepico/kernel-api",
        exports: { types: "./src/index.ts", default: "./src/index.ts" },
      },
    };
    expect(
      check({
        ...conditional,
        "packages/kernel/src/index.test.ts":
          'import "./index.ts";\nimport "./testing.ts";\nimport "./loop.ts";\n',
        "plugins/title/src/title.test.ts":
          'import "@usepico/kernel";\nimport "@usepico/kernel/testing";\nimport "@usepico/kernel-api";\nimport "@usepico/kernel-api/testing";\n',
      }),
    ).toEqual([
      testImport("packages/kernel/src/index.test.ts", 3, "./loop.ts"),
      testImport("plugins/title/src/title.test.ts", 4, "@usepico/kernel-api/testing"),
    ]);
  });

  it("fails production code anywhere that reaches a file under src/testing/ by an exports entry or by path", () => {
    expect(
      check({
        ...kernel,
        "packages/kernel-api/package.json": {
          name: "@usepico/kernel-api",
          exports: { ".": "./src/index.ts", "./testing": "./src/testing/index.ts" },
        },
        "packages/kernel-api/src/entry.ts": "export {};\n",
        "packages/kernel-api/src/testing/index.ts": 'export { S1 } from "./s1.ts";\n',
        "packages/kernel-api/src/testing/s1.ts": 'import "../entry.ts";\nexport const S1 = {};\n',
        "packages/kernel-api/src/feature.ts":
          'import "./testing/index.ts";\nimport "./testing/s1.ts";\nimport "./entry.ts";\n',
        "scripts/report.ts":
          'import "@usepico/kernel-api/testing";\nimport "../packages/kernel-api/src/testing/s1.ts";\n',
        "scripts/report.test.ts": 'import "./report.ts";\n',
      }),
    ).toEqual([
      testImport("packages/kernel-api/src/feature.ts", 1, "./testing/index.ts"),
      testImport("packages/kernel-api/src/feature.ts", 2, "./testing/s1.ts"),
      testImport("scripts/report.ts", 1, "@usepico/kernel-api/testing"),
      testImport("scripts/report.ts", 2, "../packages/kernel-api/src/testing/s1.ts"),
    ]);
  });

  it("fails production code that reaches src/testing/ through another exports entry, and lets a test", () => {
    expect(
      check({
        ...kernel,
        "packages/kernel-api/package.json": {
          name: "@usepico/kernel-api",
          exports: {
            ".": "./src/index.ts",
            "./testing": "./src/testing/index.ts",
            "./fixture": { import: "./src/testing/index.ts" },
          },
        },
        "packages/kernel-api/src/index.ts": "export {};\n",
        "packages/kernel-api/src/testing/index.ts": "export const S1 = {};\n",
        "packages/kernel/src/loop.ts":
          'import "@usepico/kernel-api/fixture";\nimport "@usepico/kernel-api";\n',
        "packages/kernel/src/loop.test.ts": 'import "@usepico/kernel-api/fixture";\n',
        "scripts/report.ts": 'import "@usepico/kernel-api/fixture";\n',
      }),
    ).toEqual([
      testImport("packages/kernel/src/loop.ts", 1, "@usepico/kernel-api/fixture"),
      testImport("scripts/report.ts", 1, "@usepico/kernel-api/fixture"),
    ]);
  });

  it("lets a package import itself by its name, and still fails another plugin importing it", () => {
    expect(
      check({
        "plugins/title/package.json": {
          name: "@usepico/title",
          exports: { ".": "./src/main.ts" },
        },
        "plugins/title/src/main.ts": "export {};\n",
        "plugins/title/src/state.ts": "export {};\n",
        "plugins/title/src/main.test.ts":
          'import "@usepico/title";\nimport "@usepico/title/src/state.ts";\n',
        "plugins/chat/src/main.ts": 'import "@usepico/title";\n',
      }),
    ).toEqual([
      layer("plugins/chat/src/main.ts", 1, "@usepico/title"),
      testImport("plugins/title/src/main.test.ts", 2, "@usepico/title/src/state.ts"),
    ]);
  });

  it("passes a test under scripts/ that imports a script, and fails one that imports another test or package code", () => {
    expect(
      check({
        ...kernel,
        "scripts/tool.ts": "export {};\n",
        "scripts/other.test.ts": "export {};\n",
        "scripts/tool.test.ts":
          'import "./tool.ts";\nimport "./other.test.ts";\nimport "../packages/kernel/src/index.ts";\n',
      }),
    ).toEqual([
      testImport("scripts/tool.test.ts", 2, "./other.test.ts"),
      testImport("scripts/tool.test.ts", 3, "../packages/kernel/src/index.ts"),
    ]);
  });
});

describe("test helpers", () => {
  const packages = {
    "packages/kernel/package.json": { name: "@usepico/kernel", exports: { ".": "./src/index.ts" } },
    "packages/kernel/src/index.ts": "export {};\n",
    "packages/kernel/src/store.ts": "export {};\n",
    "packages/kernel/test/fixtures.ts": 'import "@usepico/kernel";\n',
    "packages/kernel-api/package.json": {
      name: "@usepico/kernel-api",
      exports: { ".": "./src/index.ts" },
    },
    "packages/kernel-api/src/index.ts": "export {};\n",
    "packages/kernel-api/test/examples.ts": 'import "@usepico/kernel-api";\n',
  };

  it("lets a test import its own package's helpers, which import exports entries and each other", () => {
    expect(
      check({
        ...packages,
        "packages/kernel/test/clock.ts":
          'import "@usepico/kernel";\nimport "@usepico/kernel-api";\nimport "./fixtures.ts";\nimport "../src/index.ts";\n',
        "packages/kernel/src/contract.test.ts":
          'import "../test/fixtures.ts";\nimport "../test/clock.ts";\nimport "./index.ts";\n',
      }),
    ).toEqual([]);
  });

  it("lets a helper import a CSS Module under its package's test/, as a fixture's ./ui does", () => {
    expect(
      check({
        ...packages,
        "packages/kernel/test/fixtures/swatch/src/swatch.module.css":
          ".row { color: var(--primary) }\n",
        "packages/kernel/test/fixtures/swatch/src/ui.ts":
          'import styles from "./swatch.module.css";\nexport const row = styles.row;\n',
      }),
    ).toEqual([]);
  });

  it("still fails a test that imports a src file its package does not export", () => {
    const file = "packages/kernel/src/contract.test.ts";
    expect(
      check({ ...packages, [file]: 'import "../test/fixtures.ts";\nimport "./store.ts";\n' }),
    ).toEqual([testImport(file, 2, "./store.ts")]);
  });

  it("fails a helper that imports a src file its package does not export", () => {
    const file = "packages/kernel/test/fixtures.ts";
    expect(
      check({
        ...packages,
        [file]:
          'import "../src/index.ts";\nimport "../src/store.ts";\nimport "@usepico/kernel/src/store.ts";\n',
      }),
    ).toEqual([
      testImport(file, 2, "../src/store.ts"),
      testImport(file, 3, "@usepico/kernel/src/store.ts"),
    ]);
  });

  it("fails package code that imports a helper", () => {
    const file = "packages/kernel/src/store.ts";
    expect(
      check({
        ...packages,
        [file]: 'import "../test/fixtures.ts";\nimport "../../kernel-api/test/examples.ts";\n',
      }),
    ).toEqual([
      testImport(file, 1, "../test/fixtures.ts"),
      testImport(file, 2, "../../kernel-api/test/examples.ts"),
    ]);
  });

  it("fails package code that imports any file under a package's test/, a helper or not", () => {
    const file = "packages/kernel/src/store.ts";
    expect(
      check({
        ...packages,
        "packages/kernel/test/fixture.js": "export {};\n",
        "packages/kernel/test/old.test.ts": 'import "@usepico/kernel";\n',
        [file]: 'import "../test/fixture.js";\nimport "../test/old.test.ts";\n',
      }),
    ).toEqual([
      testImport(file, 1, "../test/fixture.js"),
      testImport(file, 2, "../test/old.test.ts"),
    ]);
  });

  it("fails a test that imports another package's helper", () => {
    const file = "packages/kernel/src/contract.test.ts";
    expect(
      check({
        ...packages,
        [file]:
          'import "../../kernel-api/test/examples.ts";\nimport "@usepico/kernel-api/test/examples.ts";\n',
      }),
    ).toEqual([
      testImport(file, 1, "../../kernel-api/test/examples.ts"),
      testImport(file, 2, "@usepico/kernel-api/test/examples.ts"),
    ]);
  });

  it("lets a test and a helper import a .md file of their own package by path, and fails a test that imports another package's", () => {
    const test = "packages/kernel/src/contract.test.ts";
    expect(
      check({
        ...packages,
        "packages/kernel/src/prompt.md": "Be brief.\n",
        "packages/kernel-api/src/prompt.md": "Be brief.\n",
        "packages/kernel/test/fixtures.ts":
          'import text from "../src/prompt.md" with { type: "text" };\nexport const prompt = text;\n',
        [test]:
          'import "../test/fixtures.ts";\nimport text from "./prompt.md" with { type: "text" };\nimport other from "../../kernel-api/src/prompt.md" with { type: "text" };\nexport const prompts = [text, other];\n',
      }),
    ).toEqual([testImport(test, 3, "../../kernel-api/src/prompt.md")]);
  });

  it("fails a test that imports a .md file under its own package's test/, where a fixture package of its own may hold it", () => {
    const test = "packages/kernel/src/contract.test.ts";
    expect(
      check({
        ...packages,
        "packages/kernel/test/fixtures/plugin-quiet/package.json": { name: "plugin-quiet" },
        "packages/kernel/test/fixtures/plugin-quiet/prompt.md": "Be brief.\n",
        "packages/kernel/test/prompt.md": "Be brief.\n",
        [test]:
          'import text from "../test/fixtures/plugin-quiet/prompt.md" with { type: "text" };\nimport own from "../test/prompt.md" with { type: "text" };\nexport const prompts = [text, own];\n',
      }),
    ).toEqual([
      testImport(test, 1, "../test/fixtures/plugin-quiet/prompt.md"),
      testImport(test, 2, "../test/prompt.md"),
    ]);
  });

  it("fails a test that imports a .md file of a package nested under its own package's src/", () => {
    const test = "packages/kernel/src/contract.test.ts";
    expect(
      check({
        ...packages,
        "packages/kernel/src/fixture/package.json": { name: "fixture" },
        "packages/kernel/src/fixture/prompt.md": "Be brief.\n",
        [test]:
          'import text from "./fixture/prompt.md" with { type: "text" };\nexport const prompt = text;\n',
      }),
    ).toEqual([testImport(test, 1, "./fixture/prompt.md")]);
  });

  it("fails a helper that its package exports", () => {
    expect(
      check({
        ...packages,
        "packages/kernel/package.json": {
          name: "@usepico/kernel",
          exports: { ".": "./src/index.ts", "./fixtures": "./test/fixtures.ts" },
        },
      }),
    ).toEqual([{ kind: "exportedTestFile", file: "packages/kernel/test/fixtures.ts" }]);
  });

  it("fails every exports target under its package's test/, a helper or not", () => {
    expect(
      check({
        ...packages,
        "packages/kernel/package.json": {
          name: "@usepico/kernel",
          exports: {
            ".": "./src/index.ts",
            "./fixture": "./test/fixture.js",
            "./old": "./test/old.test.ts",
          },
        },
        "packages/kernel/test/fixture.js": "export {};\n",
        "packages/kernel/test/old.test.ts": 'import "@usepico/kernel";\n',
      }),
    ).toEqual([
      { kind: "exportedTestFile", file: "packages/kernel/test/fixture.js" },
      { kind: "exportedTestFile", file: "packages/kernel/test/old.test.ts" },
    ]);
  });

  it("fails a test that imports a JavaScript file under its package's test/, since a helper is a .ts or .tsx file", () => {
    const file = "packages/kernel/src/contract.test.ts";
    expect(
      check({
        ...packages,
        "packages/kernel/test/fixture.js": 'import "../src/store.ts";\n',
        [file]: 'import "../test/fixture.js";\n',
      }),
    ).toEqual([testImport(file, 1, "../test/fixture.js")]);
  });
});
