import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkDeps } from "./check-deps.ts";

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
  const core = {
    "packages/core/package.json": { name: "@pico/core", exports: { ".": "./src/index.ts" } },
    "packages/core/src/index.ts": "export {};\n",
    "packages/core/src/loop.ts": "export {};\n",
    "packages/plugin-api/package.json": {
      name: "@pico/plugin-api",
      exports: { ".": "./src/index.ts", "./testing": "./src/testing.ts" },
    },
  };

  it("passes a test that imports exports entries, by name or by a relative path to their file", () => {
    expect(
      check({
        ...core,
        "packages/core/src/index.test.ts":
          'import { it } from "vitest";\nimport * as Effect from "effect/Effect";\nimport { layer } from "@effect/vitest";\nimport "./index.ts";\nimport "./index.js";\nimport "@pico/plugin-api/testing";\nimport "@pico/plugin-api";\n',
      }),
    ).toEqual([]);
  });

  it("fails a test that imports a file its package does not export", () => {
    const file = "packages/core/src/loop.test.ts";
    expect(
      check({
        ...core,
        [file]:
          'import "./loop.ts";\nimport "@pico/plugin-api/src/context.ts";\nimport type { Hidden } from "./loop.ts";\n',
      }),
    ).toEqual([
      testImport(file, 1, "./loop.ts"),
      testImport(file, 2, "@pico/plugin-api/src/context.ts"),
      testImport(file, 3, "./loop.ts"),
    ]);
  });

  it("fails a test that imports a package without exports", () => {
    const file = "plugins/title/src/index.test.ts";
    expect(
      check({
        [file]: 'import "@pico/plugin-chat/api";\n',
        "plugins/chat/src/api.ts": "export {};\n",
      }),
    ).toEqual([testImport(file, 1, "@pico/plugin-chat/api")]);
  });

  it("reads exports entries that hold conditions or fallbacks", () => {
    const conditional = {
      "packages/core/package.json": {
        name: "@pico/core",
        exports: {
          ".": { types: "./src/index.ts", import: "./src/index.ts" },
          "./testing": [{ import: "./src/testing.ts" }, "./src/testing.ts"],
        },
      },
      "packages/core/src/index.ts": "export {};\n",
      "packages/core/src/testing.ts": "export {};\n",
      "packages/core/src/loop.ts": "export {};\n",
      "packages/plugin-api/package.json": {
        name: "@pico/plugin-api",
        exports: { types: "./src/index.ts", default: "./src/index.ts" },
      },
    };
    expect(
      check({
        ...conditional,
        "packages/core/src/index.test.ts":
          'import "./index.ts";\nimport "./testing.ts";\nimport "./loop.ts";\n',
        "packages/host/src/host.test.ts":
          'import "@pico/core";\nimport "@pico/core/testing";\nimport "@pico/plugin-api";\nimport "@pico/plugin-api/testing";\n',
      }),
    ).toEqual([
      testImport("packages/core/src/index.test.ts", 3, "./loop.ts"),
      testImport("packages/host/src/host.test.ts", 4, "@pico/plugin-api/testing"),
    ]);
  });

  it("lets an app's test import @pico/plugin-api/testing, which the app's code may not", () => {
    expect(
      check({
        ...core,
        "apps/daemon/package.json": { name: "@pico/daemon", exports: { ".": "./src/main.ts" } },
        "apps/daemon/src/main.ts": 'import "@pico/plugin-api/testing";\n',
        "apps/daemon/src/main.test.ts": 'import "@pico/plugin-api/testing";\nimport "./main.ts";\n',
      }),
    ).toEqual([layer("apps/daemon/src/main.ts", 1, "@pico/plugin-api/testing")]);
  });

  it("fails package code, plugin-api's own included, that imports @pico/plugin-api/testing", () => {
    const files = {
      ...core,
      "packages/core/src/loop.ts": 'import "@pico/plugin-api/testing";\n',
      "packages/core/src/loop.test.ts": 'import "@pico/plugin-api/testing";\n',
      "packages/plugin-api/src/index.ts": 'import "@pico/plugin-api/testing";\n',
      "packages/plugin-api/test/clock.ts": 'import "@pico/plugin-api/testing";\n',
    };
    expect(check(files)).toEqual([
      testImport("packages/core/src/loop.ts", 1, "@pico/plugin-api/testing"),
      testImport("packages/plugin-api/src/index.ts", 1, "@pico/plugin-api/testing"),
    ]);
    expect(checkDeps(roots.at(-1) ?? "", ["packages/core/src/loop.ts"])).toEqual([
      expect.objectContaining({
        message: `packages/core/src/loop.ts:1 imports @pico/plugin-api/testing: only test code imports @pico/plugin-api/testing (a test imports only the public entries (package.json exports) of what it tests, @pico/plugin-api/testing, and the test helpers under its own package's test/, which import the same; package code imports no file under a package's test/; AGENTS.md "Tests")`,
      }),
    ]);
  });

  it("fails production code anywhere that reaches the testing entry by name or a file under src/testing/ by path", () => {
    expect(
      check({
        ...core,
        "packages/plugin-api/package.json": {
          name: "@pico/plugin-api",
          exports: { ".": "./src/index.ts", "./testing": "./src/testing/index.ts" },
        },
        "packages/plugin-api/src/entry.ts": "export {};\n",
        "packages/plugin-api/src/testing/index.ts": 'export { S1 } from "./s1.ts";\n',
        "packages/plugin-api/src/testing/s1.ts": 'import "../entry.ts";\nexport const S1 = {};\n',
        "packages/plugin-api/src/feature.ts":
          'import "./testing/index.ts";\nimport "./testing/s1.ts";\nimport "./entry.ts";\n',
        "scripts/report.ts":
          'import "@pico/plugin-api/testing";\nimport "../packages/plugin-api/src/testing/s1.ts";\n',
        "scripts/report.test.ts": 'import "./report.ts";\n',
      }),
    ).toEqual([
      testImport("packages/plugin-api/src/feature.ts", 1, "./testing/index.ts"),
      testImport("packages/plugin-api/src/feature.ts", 2, "./testing/s1.ts"),
      testImport("scripts/report.ts", 1, "@pico/plugin-api/testing"),
      testImport("scripts/report.ts", 2, "../packages/plugin-api/src/testing/s1.ts"),
    ]);
  });

  it("fails production code that reaches src/testing/ through another exports entry, and lets a test", () => {
    expect(
      check({
        ...core,
        "packages/plugin-api/package.json": {
          name: "@pico/plugin-api",
          exports: {
            ".": "./src/index.ts",
            "./testing": "./src/testing/index.ts",
            "./fixture": { import: "./src/testing/index.ts" },
          },
        },
        "packages/plugin-api/src/index.ts": "export {};\n",
        "packages/plugin-api/src/testing/index.ts": "export const S1 = {};\n",
        "packages/core/src/loop.ts":
          'import "@pico/plugin-api/fixture";\nimport "@pico/plugin-api";\n',
        "packages/core/src/loop.test.ts": 'import "@pico/plugin-api/fixture";\n',
        "scripts/report.ts": 'import "@pico/plugin-api/fixture";\n',
      }),
    ).toEqual([
      testImport("packages/core/src/loop.ts", 1, "@pico/plugin-api/fixture"),
      testImport("scripts/report.ts", 1, "@pico/plugin-api/fixture"),
    ]);
  });

  it("lets a package import itself by its package.json name, and still fails another app importing it", () => {
    expect(
      check({
        "apps/daemon/package.json": { name: "@pico/daemon", exports: { ".": "./src/main.ts" } },
        "apps/daemon/src/main.ts": "export {};\n",
        "apps/daemon/src/state.ts": "export {};\n",
        "apps/daemon/src/main.test.ts":
          'import "@pico/daemon";\nimport "@pico/daemon/src/state.ts";\n',
        "apps/desktop/src/main.ts": 'import "@pico/daemon";\n',
      }),
    ).toEqual([
      testImport("apps/daemon/src/main.test.ts", 2, "@pico/daemon/src/state.ts"),
      layer("apps/desktop/src/main.ts", 1, "@pico/daemon"),
    ]);
  });

  it("passes a test under scripts/ that imports a script, and fails one that imports another test or package code", () => {
    expect(
      check({
        ...core,
        "scripts/tool.ts": "export {};\n",
        "scripts/other.test.ts": "export {};\n",
        "scripts/tool.test.ts":
          'import "./tool.ts";\nimport "./other.test.ts";\nimport "../packages/core/src/index.ts";\n',
      }),
    ).toEqual([
      testImport("scripts/tool.test.ts", 2, "./other.test.ts"),
      testImport("scripts/tool.test.ts", 3, "../packages/core/src/index.ts"),
    ]);
  });
});

describe("test helpers", () => {
  const packages = {
    "packages/core/package.json": { name: "@pico/core", exports: { ".": "./src/index.ts" } },
    "packages/core/src/index.ts": "export {};\n",
    "packages/core/src/store.ts": "export {};\n",
    "packages/core/test/fixtures.ts": 'import "@pico/core";\n',
    "packages/plugin-api/package.json": {
      name: "@pico/plugin-api",
      exports: { ".": "./src/index.ts", "./testing": "./src/testing.ts" },
    },
    "packages/plugin-api/src/index.ts": "export {};\n",
    "packages/plugin-api/test/examples.ts": 'import "@pico/plugin-api";\n',
  };

  it("lets a test import its own package's helpers, which import exports entries, @pico/plugin-api/testing and each other", () => {
    expect(
      check({
        ...packages,
        "packages/core/test/clock.ts":
          'import "@pico/core";\nimport "@pico/plugin-api";\nimport "@pico/plugin-api/testing";\nimport "./fixtures.ts";\nimport "../src/index.ts";\n',
        "packages/core/src/contract.test.ts":
          'import "../test/fixtures.ts";\nimport "../test/clock.ts";\nimport "./index.ts";\n',
      }),
    ).toEqual([]);
  });

  it("still fails a test that imports a src file its package does not export", () => {
    const file = "packages/core/src/contract.test.ts";
    expect(
      check({ ...packages, [file]: 'import "../test/fixtures.ts";\nimport "./store.ts";\n' }),
    ).toEqual([testImport(file, 2, "./store.ts")]);
  });

  it("fails a helper that imports a src file its package does not export", () => {
    const file = "packages/core/test/fixtures.ts";
    expect(
      check({
        ...packages,
        [file]:
          'import "../src/index.ts";\nimport "../src/store.ts";\nimport "@pico/core/src/store.ts";\n',
      }),
    ).toEqual([
      testImport(file, 2, "../src/store.ts"),
      testImport(file, 3, "@pico/core/src/store.ts"),
    ]);
  });

  it("fails package code that imports a helper", () => {
    const file = "packages/core/src/store.ts";
    expect(
      check({
        ...packages,
        [file]: 'import "../test/fixtures.ts";\nimport "../../plugin-api/test/examples.ts";\n',
      }),
    ).toEqual([
      testImport(file, 1, "../test/fixtures.ts"),
      testImport(file, 2, "../../plugin-api/test/examples.ts"),
    ]);
  });

  it("fails package code that imports any file under a package's test/, a helper or not", () => {
    const file = "packages/core/src/store.ts";
    expect(
      check({
        ...packages,
        "packages/core/test/fixture.js": "export {};\n",
        "packages/core/test/old.test.ts": 'import "@pico/core";\n',
        [file]: 'import "../test/fixture.js";\nimport "../test/old.test.ts";\n',
      }),
    ).toEqual([
      testImport(file, 1, "../test/fixture.js"),
      testImport(file, 2, "../test/old.test.ts"),
    ]);
  });

  it("fails a test that imports another package's helper", () => {
    const file = "packages/core/src/contract.test.ts";
    expect(
      check({
        ...packages,
        [file]:
          'import "../../plugin-api/test/examples.ts";\nimport "@pico/plugin-api/test/examples.ts";\n',
      }),
    ).toEqual([
      testImport(file, 1, "../../plugin-api/test/examples.ts"),
      testImport(file, 2, "@pico/plugin-api/test/examples.ts"),
    ]);
  });

  it("fails a helper that its package exports", () => {
    expect(
      check({
        ...packages,
        "packages/core/package.json": {
          name: "@pico/core",
          exports: { ".": "./src/index.ts", "./fixtures": "./test/fixtures.ts" },
        },
      }),
    ).toEqual([{ kind: "exportedTestFile", file: "packages/core/test/fixtures.ts" }]);
  });

  it("fails every exports target under its package's test/, a helper or not", () => {
    expect(
      check({
        ...packages,
        "packages/core/package.json": {
          name: "@pico/core",
          exports: {
            ".": "./src/index.ts",
            "./fixture": "./test/fixture.js",
            "./old": "./test/old.test.ts",
          },
        },
        "packages/core/test/fixture.js": "export {};\n",
        "packages/core/test/old.test.ts": 'import "@pico/core";\n',
      }),
    ).toEqual([
      { kind: "exportedTestFile", file: "packages/core/test/fixture.js" },
      { kind: "exportedTestFile", file: "packages/core/test/old.test.ts" },
    ]);
  });

  it("fails a test that imports a JavaScript file under its package's test/, since a helper is a .ts or .tsx file", () => {
    const file = "packages/core/src/contract.test.ts";
    expect(
      check({
        ...packages,
        "packages/core/test/fixture.js": 'import "../src/store.ts";\n',
        [file]: 'import "../test/fixture.js";\n',
      }),
    ).toEqual([testImport(file, 1, "../test/fixture.js")]);
  });
});
