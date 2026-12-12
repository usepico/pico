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
          "packages/plugin-api/src/leak.ts:1 imports @pico/core: it is layer core, and layer plugin-api imports no other pico package (the layer table in scripts/check-deps.ts)",
      },
    ]);
  });

  it("fails kernel-api importing any other pico package, the old plugin-api among them", () => {
    const file = "packages/kernel-api/src/index.ts";
    const root = mkdtempSync(join(tmpdir(), "check-deps-"));
    roots.push(root);
    mkdirSync(join(root, "packages/kernel-api/src"), { recursive: true });
    writeFileSync(
      join(root, file),
      'import * as Effect from "effect/Effect";\nimport "./action.ts";\nimport "@pico/plugin-api";\nimport "@pico/core";\nimport "../../plugin-api/src/index.ts";\n',
    );
    expect(checkDeps(root, [file]).map(({ message }) => message)).toEqual([
      "packages/kernel-api/src/index.ts:3 imports @pico/plugin-api: it is layer plugin-api, and layer kernel-api imports no other pico package (the layer table in scripts/check-deps.ts)",
      "packages/kernel-api/src/index.ts:4 imports @pico/core: it is layer core, and layer kernel-api imports no other pico package (the layer table in scripts/check-deps.ts)",
      "packages/kernel-api/src/index.ts:5 imports ../../plugin-api/src/index.ts: it is layer plugin-api, and layer kernel-api imports no other pico package (the layer table in scripts/check-deps.ts)",
    ]);
  });

  it("passes kernel importing kernel-api and effect, and fails it importing any other pico package", () => {
    const file = "packages/kernel/src/boot.ts";
    const root = mkdtempSync(join(tmpdir(), "check-deps-"));
    roots.push(root);
    mkdirSync(join(root, "packages/kernel/src"), { recursive: true });
    writeFileSync(
      join(root, file),
      'import * as Effect from "effect/Effect";\nimport "@pico/kernel-api";\nimport "./plugin.ts";\nimport "@pico/plugin-api";\nimport "@pico/core";\nimport "../../host/src/index.ts";\n',
    );
    expect(checkDeps(root, [file]).map(({ message }) => message)).toEqual([
      "packages/kernel/src/boot.ts:4 imports @pico/plugin-api: it is layer plugin-api, and layer kernel imports only kernel-api (the layer table in scripts/check-deps.ts)",
      "packages/kernel/src/boot.ts:5 imports @pico/core: it is layer core, and layer kernel imports only kernel-api (the layer table in scripts/check-deps.ts)",
      "packages/kernel/src/boot.ts:6 imports ../../host/src/index.ts: it is layer host, and layer kernel imports only kernel-api (the layer table in scripts/check-deps.ts)",
    ]);
  });

  it("passes every import direction AGENTS.md allows", () => {
    expect(
      check({
        "packages/core/src/loop.ts": 'import "@pico/plugin-api";\n',
        "packages/host/src/host.ts": 'import "@pico/core";\nimport "@pico/plugin-api";\n',
        "packages/protocol/src/wire.ts": 'import "@pico/plugin-api";\n',
        "packages/sqlite/src/db.ts":
          'import * as Effect from "effect/Effect";\nimport "./migrate.ts";\n',
        "plugins/title/src/index.ts":
          'import "@pico/plugin-api";\nimport "@pico/kernel-api";\nimport "@pico/sqlite";\nimport "@pico/plugin-chat/api";\nimport "./api.ts";\nimport "@pico/plugin-title";\n',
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
    ["a plugin", "plugins/title/src/index.ts", "@pico/kernel"],
    ["a plugin", "plugins/title/src/index.ts", "@pico/core"],
    ["a plugin", "plugins/title/src/index.ts", "@pico/protocol"],
    ["a plugin", "plugins/title/src/index.ts", "@pico/host"],
    ["an app", "apps/cli/src/main.ts", "@pico/core"],
    ["an app", "apps/cli/src/main.ts", "@pico/plugin-api"],
    ["an app", "apps/cli/src/main.ts", "@pico/plugin-title"],
    ["an app", "apps/cli/src/main.ts", "@pico/plugin-title/api"],
    ["the daemon", "apps/daemon/src/main.ts", "@pico/core"],
    ["the daemon", "apps/daemon/src/main.ts", "@pico/sqlite"],
  ])("fails %s importing %s", (_, file, specifier) => {
    expect(check({ [file]: `import "${specifier}";\n` })).toEqual([layer(file, 1, specifier)]);
  });

  it("fails sqlite importing any pico package, plugin-api and kernel-api among them", () => {
    const file = "packages/sqlite/src/database.ts";
    expect(check({ [file]: 'import "@pico/plugin-api";\nimport "@pico/kernel-api";\n' })).toEqual([
      layer(file, 1, "@pico/plugin-api"),
      layer(file, 2, "@pico/kernel-api"),
    ]);
  });

  it("passes a plugin's tests and test helpers importing @pico/kernel, which the plugin's code may not", () => {
    expect(
      check({
        "packages/kernel/package.json": {
          name: "@pico/kernel",
          exports: { ".": "./src/index.ts" },
        },
        "plugins/title/package.json": {
          name: "@pico/plugin-title",
          exports: { ".": "./src/index.ts" },
        },
        "plugins/title/src/index.ts": 'import "@pico/kernel";\n',
        "plugins/title/src/title.test.ts": 'import "@pico/kernel";\nimport "../test/boot.ts";\n',
        "plugins/title/test/boot.ts": 'import "@pico/kernel";\n',
      }),
    ).toEqual([layer("plugins/title/src/index.ts", 1, "@pico/kernel")]);
  });

  it("passes the daemon importing @pico/plugin-api and a builtin plugin's main entry, which another app may not", () => {
    expect(
      check({
        "apps/daemon/src/builtins.ts":
          'import "@pico/plugin-api";\nimport "@pico/plugin-title";\nimport "@pico/host/api";\n',
        "apps/cli/src/main.ts": 'import "@pico/plugin-api";\nimport "@pico/plugin-title";\n',
      }),
    ).toEqual([
      layer("apps/cli/src/main.ts", 1, "@pico/plugin-api"),
      layer("apps/cli/src/main.ts", 2, "@pico/plugin-title"),
    ]);
  });

  it("fails the daemon reaching a builtin plugin anywhere but its main entry", () => {
    const root = mkdtempSync(join(tmpdir(), "check-deps-"));
    roots.push(root);
    mkdirSync(join(root, "apps/daemon/src"), { recursive: true });
    writeFileSync(
      join(root, "apps/daemon/src/builtins.ts"),
      'import "@pico/plugin-title/api";\nimport "../../../plugins/title/src/index.ts";\n',
    );
    expect(checkDeps(root, ["apps/daemon/src/builtins.ts"]).map(({ message }) => message)).toEqual([
      "apps/daemon/src/builtins.ts:1 imports @pico/plugin-title/api: the daemon reaches a builtin plugin only through its main entry, @pico/plugin-title (the layer table in scripts/check-deps.ts)",
      "apps/daemon/src/builtins.ts:2 imports ../../../plugins/title/src/index.ts: the daemon reaches a builtin plugin only through its main entry, @pico/plugin-title (the layer table in scripts/check-deps.ts)",
    ]);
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

  it("passes a plugin's tests and test helpers importing another plugin's main entry, which the plugin's code may not", () => {
    expect(
      check({
        "plugins/chat/package.json": {
          name: "@pico/plugin-chat",
          exports: { ".": "./src/index.ts", "./api": "./src/api.ts" },
        },
        "plugins/title/src/index.ts": 'import "@pico/plugin-chat";\n',
        "plugins/title/src/title.test.ts":
          'import "@pico/plugin-chat";\nimport "../test/boot.ts";\n',
        "plugins/title/test/boot.ts": 'import "@pico/plugin-chat";\n',
      }),
    ).toEqual([layer("plugins/title/src/index.ts", 1, "@pico/plugin-chat")]);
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
          "packages/foo/src/a.ts: no layer owns packages/foo; add packages/foo to the layer table in scripts/check-deps.ts",
      },
      {
        kind: "noLayer",
        file: "packages/foo/src/b.ts",
        message:
          "packages/foo/src/b.ts: no layer owns packages/foo; add packages/foo to the layer table in scripts/check-deps.ts",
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
