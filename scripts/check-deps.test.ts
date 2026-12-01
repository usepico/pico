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

describe("layer table", () => {
  it("names the file, the import and the rule when plugin-api imports core", () => {
    const root = mkdtempSync(join(tmpdir(), "check-deps-"));
    roots.push(root);
    mkdirSync(join(root, "packages/plugin-api/src"), { recursive: true });
    writeFileSync(join(root, "packages/plugin-api/src/leak.ts"), 'import "@pico/core";\n');
    expect(checkDeps(root, ["packages/plugin-api/src/leak.ts"])).toEqual([
      {
        kind: "layer",
        file: "packages/plugin-api/src/leak.ts",
        line: 1,
        specifier: "@pico/core",
        message:
          'packages/plugin-api/src/leak.ts:1 imports @pico/core: it is layer core, and layer plugin-api imports no other pico package (the layer table in scripts/check-deps.ts, from AGENTS.md "Boundaries")',
      },
    ]);
  });

  it("passes every import direction AGENTS.md allows", () => {
    expect(
      check({
        "packages/core/src/loop.ts": 'import "@pico/plugin-api";\n',
        "packages/host/src/host.ts": 'import "@pico/core";\nimport "@pico/plugin-api";\n',
        "packages/protocol/src/wire.ts": 'import "@pico/plugin-api";\n',
        "packages/sqlite/src/db.ts": 'import "@pico/plugin-api";\n',
        "plugins/title/src/index.ts":
          'import "@pico/plugin-api";\nimport "@pico/sqlite";\nimport "@pico/plugin-chat/api";\nimport "./api.ts";\nimport "@pico/plugin-title";\n',
        "apps/daemon/src/main.ts": 'import "@pico/host";\nimport "@pico/protocol";\n',
        "packages/plugin-api/src/index.ts":
          'import * as Effect from "effect/Effect";\nimport "node:fs";\nimport "./context.ts";\n',
      }),
    ).toEqual([]);
  });

  it.each([
    ["plugin-api", "packages/plugin-api/src/index.ts", "@pico/sqlite"],
    ["core", "packages/core/src/loop.ts", "@pico/host"],
    ["core", "packages/core/src/loop.ts", "@pico/sqlite"],
    ["host", "packages/host/src/host.ts", "@pico/protocol"],
    ["host", "packages/host/src/host.ts", "@pico/plugin-title/api"],
    ["protocol", "packages/protocol/src/wire.ts", "@pico/core"],
    ["sqlite", "packages/sqlite/src/db.ts", "@pico/core"],
    ["a plugin", "plugins/title/src/index.ts", "@pico/core"],
    ["a plugin", "plugins/title/src/index.ts", "@pico/protocol"],
    ["a plugin", "plugins/title/src/index.ts", "@pico/host"],
    ["an app", "apps/daemon/src/main.ts", "@pico/core"],
    ["an app", "apps/daemon/src/main.ts", "@pico/plugin-api"],
    ["an app", "apps/daemon/src/main.ts", "@pico/plugin-title/api"],
  ])("fails %s importing %s", (_, file, specifier) => {
    expect(check({ [file]: `import "${specifier}";\n` })).toEqual([layer(file, 1, specifier)]);
  });

  it("fails a plugin reaching another plugin anywhere but its /api entry", () => {
    expect(
      check({
        "plugins/title/src/index.ts":
          'import "@pico/plugin-chat";\nimport "@pico/plugin-chat/src/store.ts";\nimport "../../chat/src/api.ts";\n',
      }),
    ).toEqual([
      layer("plugins/title/src/index.ts", 1, "@pico/plugin-chat"),
      layer("plugins/title/src/index.ts", 2, "@pico/plugin-chat/src/store.ts"),
      layer("plugins/title/src/index.ts", 3, "../../chat/src/api.ts"),
    ]);
  });

  it("counts a relative import into another layer's directory as an import of that layer", () => {
    expect(
      check({
        "packages/plugin-api/src/index.ts": 'import "../../core/src/loop.ts";\n',
        "packages/core/src/loop.ts": 'import "../../plugin-api/src/index.ts";\n',
        "plugins/title/src/index.ts": 'import "../../../scripts/tool.ts";\n',
      }),
    ).toEqual([
      layer("packages/plugin-api/src/index.ts", 1, "../../core/src/loop.ts"),
      layer("plugins/title/src/index.ts", 1, "../../../scripts/tool.ts"),
    ]);
  });

  it("counts type-only imports, re-exports, dynamic imports, import types and loader calls", () => {
    const file = "packages/plugin-api/src/index.ts";
    expect(
      check({
        [file]:
          'import type { Loop } from "@pico/core";\nexport * from "@pico/host";\nexport const late = () => import("@pico/sqlite");\nexport type Wire = import("@pico/protocol").Wire;\nexport const a = require("@pico/core");\nexport const b = module.require("@pico/host");\nexport const c = import.meta.require("../../sqlite/src/db.ts");\nexport const d = module["require"]("@pico/protocol");\n',
      }),
    ).toEqual([
      layer(file, 1, "@pico/core"),
      layer(file, 2, "@pico/host"),
      layer(file, 3, "@pico/sqlite"),
      layer(file, 4, "@pico/protocol"),
      layer(file, 5, "@pico/core"),
      layer(file, 6, "@pico/host"),
      layer(file, 7, "../../sqlite/src/db.ts"),
      layer(file, 8, "@pico/protocol"),
    ]);
  });

  it("fails a pico package that belongs to no layer", () => {
    expect(check({ "plugins/title/src/index.ts": 'import "@pico/agent";\n' })).toEqual([
      layer("plugins/title/src/index.ts", 1, "@pico/agent"),
    ]);
  });

  it("fails a source file in a directory under packages/, plugins/ or apps/ that no layer owns", () => {
    const root = mkdtempSync(join(tmpdir(), "check-deps-"));
    roots.push(root);
    mkdirSync(join(root, "packages/foo/src"), { recursive: true });
    writeFileSync(join(root, "packages/foo/src/a.ts"), 'import "@pico/core";\n');
    writeFileSync(join(root, "packages/foo/src/b.ts"), "export {};\n");
    expect(checkDeps(root, ["packages/foo/src/a.ts", "packages/foo/src/b.ts"])).toEqual([
      {
        kind: "noLayer",
        file: "packages/foo/src/a.ts",
        message:
          'packages/foo/src/a.ts: no layer owns packages/foo; add packages/foo to the layer table in scripts/check-deps.ts (AGENTS.md "Boundaries")',
      },
      {
        kind: "noLayer",
        file: "packages/foo/src/b.ts",
        message:
          'packages/foo/src/b.ts: no layer owns packages/foo; add packages/foo to the layer table in scripts/check-deps.ts (AGENTS.md "Boundaries")',
      },
    ]);
  });

  it("fails a source file directly in packages/, plugins/ or apps/, outside any package directory", () => {
    const root = mkdtempSync(join(tmpdir(), "check-deps-"));
    roots.push(root);
    const files = ["apps/util.ts", "packages/utility.ts", "plugins/shared.tsx"];
    for (const file of files) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), "export {};\n");
    }
    expect(checkDeps(root, files)).toEqual([
      {
        kind: "noPackage",
        file: "apps/util.ts",
        message:
          "apps/util.ts sits directly in apps/, which holds only package directories; move it into one (docs/design.md section 3)",
      },
      {
        kind: "noPackage",
        file: "packages/utility.ts",
        message:
          "packages/utility.ts sits directly in packages/, which holds only package directories; move it into one (docs/design.md section 3)",
      },
      {
        kind: "noPackage",
        file: "plugins/shared.tsx",
        message:
          "plugins/shared.tsx sits directly in plugins/, which holds only package directories; move it into one (docs/design.md section 3)",
      },
    ]);
  });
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
