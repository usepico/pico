import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkDeps, type Violation } from "./check-deps.ts";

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
  it("fails kernel-api importing any other pico package", () => {
    const file = "packages/kernel-api/src/index.ts";
    const root = mkdtempSync(join(tmpdir(), "check-deps-"));
    roots.push(root);
    mkdirSync(join(root, "packages/kernel-api/src"), { recursive: true });
    writeFileSync(
      join(root, file),
      'import * as Effect from "effect/Effect";\nimport "./action.ts";\nimport "@usepico/kernel";\nimport "@usepico/sqlite";\nimport "../../kernel/src/index.ts";\n',
    );
    expect(checkDeps(root, [file]).map(({ message }) => message)).toEqual([
      "packages/kernel-api/src/index.ts:3 imports @usepico/kernel: it is layer kernel, and layer kernel-api imports no other pico package (the layer table in scripts/check-deps.ts)",
      "packages/kernel-api/src/index.ts:4 imports @usepico/sqlite: it is layer sqlite, and layer kernel-api imports no other pico package (the layer table in scripts/check-deps.ts)",
      "packages/kernel-api/src/index.ts:5 imports ../../kernel/src/index.ts: it is layer kernel, and layer kernel-api imports no other pico package (the layer table in scripts/check-deps.ts)",
    ]);
  });

  it("passes kernel importing kernel-api and effect, and fails it importing any other pico package", () => {
    const file = "packages/kernel/src/boot.ts";
    const root = mkdtempSync(join(tmpdir(), "check-deps-"));
    roots.push(root);
    mkdirSync(join(root, "packages/kernel/src"), { recursive: true });
    mkdirSync(join(root, "plugins/transcript"), { recursive: true });
    writeFileSync(
      join(root, "plugins/transcript/package.json"),
      '{ "name": "@usepico/transcript" }',
    );
    writeFileSync(
      join(root, file),
      'import * as Effect from "effect/Effect";\nimport "@usepico/kernel-api";\nimport "./plugin.ts";\nimport "@usepico/sqlite";\nimport "@usepico/transcript/api";\nimport "../../sqlite/src/index.ts";\n',
    );
    expect(checkDeps(root, [file]).map(({ message }) => message)).toEqual([
      "packages/kernel/src/boot.ts:4 imports @usepico/sqlite: it is layer sqlite, and layer kernel imports only kernel-api (the layer table in scripts/check-deps.ts)",
      "packages/kernel/src/boot.ts:5 imports @usepico/transcript/api: it is layer plugin, and layer kernel imports only kernel-api (the layer table in scripts/check-deps.ts)",
      "packages/kernel/src/boot.ts:6 imports ../../sqlite/src/index.ts: it is layer sqlite, and layer kernel imports only kernel-api (the layer table in scripts/check-deps.ts)",
    ]);
  });

  it("passes every import direction the layer table allows", () => {
    expect(
      check({
        "packages/kernel/src/boot.ts": 'import "@usepico/kernel-api";\n',
        "plugins/chat/package.json": { name: "@usepico/chat" },
        "plugins/title/package.json": { name: "@usepico/title" },
        "packages/sqlite/src/db.ts":
          'import * as Effect from "effect/Effect";\nimport "./migrate.ts";\n',
        "plugins/title/src/index.ts":
          'import "@usepico/kernel-api";\nimport "@usepico/sqlite";\nimport "@usepico/chat/api";\nimport "./api.ts";\nimport "@usepico/title";\nimport "@usepico/fts/words";\nimport "@usepico/time-text";\nimport "@usepico/ulid";\nimport "@usepico/device-channel";\nimport "@usepico/relay-channel";\n',
        "packages/kernel-api/src/index.ts":
          'import * as Effect from "effect/Effect";\nimport "node:fs";\nimport "./context.ts";\n',
        "packages/relay-service/src/room.ts": 'import "@usepico/relay-channel";\n',
      }),
    ).toEqual([]);
  });

  it.each([
    ["kernel-api", "packages/kernel-api/src/index.ts", "@usepico/sqlite"],
    ["kernel", "packages/kernel/src/boot.ts", "@usepico/title/api"],
    ["sqlite", "packages/sqlite/src/db.ts", "@usepico/title/api"],
    ["fts", "packages/fts/src/words.ts", "@usepico/sqlite"],
    ["time-text", "packages/time-text/src/index.ts", "@usepico/kernel-api"],
    ["ulid", "packages/ulid/src/index.ts", "@usepico/kernel-api"],
    ["relay-channel", "packages/relay-channel/src/channel.ts", "@usepico/relay-service"],
    ["relay-service", "packages/relay-service/src/worker.ts", "@usepico/kernel-api"],
    ["a plugin", "plugins/title/src/index.ts", "@usepico/kernel"],
  ])("fails %s importing %s", (_, file, specifier) => {
    expect(check({ [file]: `import "${specifier}";\n` })).toEqual([layer(file, 1, specifier)]);
  });

  it("fails fts, time-text and ulid importing a plugin's /api entry", () => {
    expect(
      check({
        "plugins/title/package.json": { name: "@usepico/title" },
        "packages/fts/src/words.ts": 'import "@usepico/title/api";\n',
        "packages/time-text/src/index.ts": 'import "@usepico/title/api";\n',
        "packages/ulid/src/index.ts": 'import "@usepico/title/api";\n',
      }),
    ).toEqual([
      layer("packages/fts/src/words.ts", 1, "@usepico/title/api"),
      layer("packages/time-text/src/index.ts", 1, "@usepico/title/api"),
      layer("packages/ulid/src/index.ts", 1, "@usepico/title/api"),
    ]);
  });

  it("fails sqlite importing any pico package, kernel and kernel-api among them", () => {
    const file = "packages/sqlite/src/database.ts";
    expect(check({ [file]: 'import "@usepico/kernel";\nimport "@usepico/kernel-api";\n' })).toEqual(
      [layer(file, 1, "@usepico/kernel"), layer(file, 2, "@usepico/kernel-api")],
    );
  });

  it("passes a plugin's tests and test helpers importing @usepico/kernel, which the plugin's code may not", () => {
    expect(
      check({
        "packages/kernel/package.json": {
          name: "@usepico/kernel",
          exports: { ".": "./src/index.ts" },
        },
        "plugins/title/package.json": {
          name: "@usepico/title",
          exports: { ".": "./src/index.ts" },
        },
        "plugins/title/src/index.ts": 'import "@usepico/kernel";\n',
        "plugins/title/src/title.test.ts": 'import "@usepico/kernel";\nimport "../test/boot.ts";\n',
        "plugins/title/test/boot.ts": 'import "@usepico/kernel";\n',
      }),
    ).toEqual([layer("plugins/title/src/index.ts", 1, "@usepico/kernel")]);
  });

  it("passes a plugin's tests importing @usepico/relay-service, which the plugin's code may not", () => {
    expect(
      check({
        "packages/relay-service/package.json": {
          name: "@usepico/relay-service",
          exports: { "./local": "./src/local.ts" },
        },
        "plugins/title/src/index.ts": 'import "@usepico/relay-service/local";\n',
        "plugins/title/src/title.test.ts": 'import "@usepico/relay-service/local";\n',
      }),
    ).toEqual([layer("plugins/title/src/index.ts", 1, "@usepico/relay-service/local")]);
  });

  it("fails a plugin reaching another plugin anywhere but its /api entry, another exported entry among them", () => {
    expect(
      check({
        "plugins/chat/package.json": {
          name: "@usepico/chat",
          exports: {
            ".": "./src/index.ts",
            "./api": "./src/api.ts",
            "./client": "./src/client.ts",
          },
        },
        "plugins/title/src/index.ts":
          'import "@usepico/chat";\nimport "@usepico/chat/src/store.ts";\nimport "../../chat/src/api.ts";\nimport "@usepico/chat/client";\nimport "@usepico/chat/api";\n',
      }),
    ).toEqual([
      layer("plugins/title/src/index.ts", 1, "@usepico/chat"),
      layer("plugins/title/src/index.ts", 2, "@usepico/chat/src/store.ts"),
      layer("plugins/title/src/index.ts", 3, "../../chat/src/api.ts"),
      layer("plugins/title/src/index.ts", 4, "@usepico/chat/client"),
    ]);
  });

  it("passes a plugin's tests and test helpers importing another plugin's main entry, which the plugin's code may not", () => {
    expect(
      check({
        "plugins/chat/package.json": {
          name: "@usepico/chat",
          exports: { ".": "./src/index.ts", "./api": "./src/api.ts" },
        },
        "plugins/title/src/index.ts": 'import "@usepico/chat";\n',
        "plugins/title/src/title.test.ts": 'import "@usepico/chat";\nimport "../test/boot.ts";\n',
        "plugins/title/test/boot.ts": 'import "@usepico/chat";\n',
      }),
    ).toEqual([layer("plugins/title/src/index.ts", 1, "@usepico/chat")]);
  });

  it("passes a plugin's tests and test helpers importing another plugin's /testing entry, and fails the plugin's code and the host's tests importing it", () => {
    const specifier = "@usepico/models/testing";
    expect(
      check({
        "plugins/models/package.json": {
          name: "@usepico/models",
          exports: { "./testing": "./src/testing/fake.ts" },
        },
        "plugins/title/src/index.ts": `import "${specifier}";\n`,
        "plugins/title/src/title.test.ts": `import "${specifier}";\n`,
        "plugins/title/test/boot.ts": `import "${specifier}";\n`,
        "packages/host/src/boot.test.ts": `import "${specifier}";\n`,
      }),
    ).toEqual([
      layer("packages/host/src/boot.test.ts", 1, specifier),
      layer("plugins/title/src/index.ts", 1, specifier),
      { ...layer("plugins/title/src/index.ts", 1, specifier), kind: "testImport" },
    ]);
  });

  it("passes host importing kernel and kernel-api and its tests importing plugins, and fails host code importing a plugin", () => {
    expect(
      check({
        "plugins/loop/package.json": {
          name: "@usepico/loop",
          exports: { ".": "./src/index.ts", "./api": "./src/api.ts" },
        },
        "packages/host/src/layer.ts":
          'import "@usepico/kernel";\nimport "@usepico/kernel-api";\nimport "@usepico/loop";\nimport "@usepico/loop/api";\n',
        "packages/host/src/boot.test.ts":
          'import "@usepico/loop";\nimport "@usepico/loop/api";\nimport "../test/host.ts";\n',
        "packages/host/test/host.ts": 'import "@usepico/loop";\n',
      }),
    ).toEqual([
      layer("packages/host/src/layer.ts", 3, "@usepico/loop"),
      layer("packages/host/src/layer.ts", 4, "@usepico/loop/api"),
    ]);
  });

  it("passes the daemon importing host and kernel-api, and fails it importing kernel, sqlite or any entry of a plugin", () => {
    expect(
      check({
        "plugins/loop/package.json": {
          name: "@usepico/loop",
          exports: { ".": "./src/index.ts", "./api": "./src/api.ts" },
        },
        "packages/daemon/src/builtins.ts":
          'import "@usepico/host";\nimport "@usepico/kernel-api";\nimport "@usepico/kernel";\nimport "@usepico/sqlite";\nimport "@usepico/loop";\nimport "@usepico/loop/api";\n',
      }),
    ).toEqual([
      layer("packages/daemon/src/builtins.ts", 3, "@usepico/kernel"),
      layer("packages/daemon/src/builtins.ts", 4, "@usepico/sqlite"),
      layer("packages/daemon/src/builtins.ts", 5, "@usepico/loop"),
      layer("packages/daemon/src/builtins.ts", 6, "@usepico/loop/api"),
      { kind: "pluginReach", file: "packages/daemon/src/builtins.ts" },
      { kind: "pluginReach", file: "packages/daemon/src/builtins.ts" },
    ]);
  });

  it("fails every other package importing the daemon, its tests among them", () => {
    expect(
      check({
        "packages/host/src/layer.ts": 'import "@usepico/daemon";\n',
        "packages/host/src/boot.test.ts": 'import "@usepico/daemon";\n',
        "plugins/loop/src/index.ts": 'import "../../../packages/daemon/src/daemon.ts";\n',
      }),
    ).toEqual([
      layer("packages/host/src/boot.test.ts", 1, "@usepico/daemon"),
      {
        kind: "testImport",
        file: "packages/host/src/boot.test.ts",
        line: 1,
        specifier: "@usepico/daemon",
      },
      layer("packages/host/src/layer.ts", 1, "@usepico/daemon"),
      layer("plugins/loop/src/index.ts", 1, "../../../packages/daemon/src/daemon.ts"),
    ]);
  });

  it("passes the runtime importing the daemon and its tests importing host and a plugin's exported entries, and fails runtime code importing host, kernel or a plugin", () => {
    expect(
      check({
        "plugins/server/package.json": {
          name: "@usepico/server",
          exports: { ".": "./src/index.ts", "./client": "./src/client.ts" },
        },
        "packages/daemon/package.json": {
          name: "@usepico/daemon",
          exports: { ".": "./src/index.ts" },
        },
        "packages/host/package.json": { name: "@usepico/host", exports: { ".": "./src/index.ts" } },
        "packages/runtime/src/main.ts":
          'import "@usepico/daemon";\nimport "@usepico/host";\nimport "@usepico/kernel";\nimport "@usepico/server/client";\n',
        "packages/runtime/src/daemon.test.ts":
          'import "@usepico/daemon";\nimport "../test/runtime-process.ts";\n',
        "packages/runtime/test/runtime-process.ts":
          'import "@usepico/host";\nimport "@usepico/server/client";\nimport "@usepico/server/api";\nimport "@usepico/server/src/server.ts";\n',
      }),
    ).toEqual([
      layer("packages/runtime/src/main.ts", 2, "@usepico/host"),
      layer("packages/runtime/src/main.ts", 3, "@usepico/kernel"),
      layer("packages/runtime/src/main.ts", 4, "@usepico/server/client"),
      layer("packages/runtime/test/runtime-process.ts", 3, "@usepico/server/api"),
      {
        kind: "testImport",
        file: "packages/runtime/test/runtime-process.ts",
        line: 3,
        specifier: "@usepico/server/api",
      },
      layer("packages/runtime/test/runtime-process.ts", 4, "@usepico/server/src/server.ts"),
      {
        kind: "testImport",
        file: "packages/runtime/test/runtime-process.ts",
        line: 4,
        specifier: "@usepico/server/src/server.ts",
      },
      { kind: "pluginReach", file: "packages/runtime/src/main.ts" },
    ]);
  });

  it("fails every other package importing the runtime, the daemon among them", () => {
    const files = {
      "packages/daemon/src/daemon.ts": 'import "@usepico/runtime";\n',
      "packages/daemon/src/exit-code.ts": 'import "../../runtime/src/main.ts";\n',
      "packages/host/src/layer.ts": 'import "@usepico/runtime";\n',
    };
    const root = mkdtempSync(join(tmpdir(), "check-deps-"));
    roots.push(root);
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    }
    expect(checkDeps(root, Object.keys(files)).map(({ message }) => message)).toEqual([
      "packages/daemon/src/daemon.ts:1 imports @usepico/runtime: it is layer runtime, and layer daemon imports only host, kernel-api, page-build (the layer table in scripts/check-deps.ts)",
      "packages/daemon/src/exit-code.ts:1 imports ../../runtime/src/main.ts: it is layer runtime, and layer daemon imports only host, kernel-api, page-build (the layer table in scripts/check-deps.ts)",
      "packages/host/src/layer.ts:1 imports @usepico/runtime: it is layer runtime, and layer host imports only kernel-api, kernel, page-build (the layer table in scripts/check-deps.ts)",
    ]);
  });

  it("counts a relative import into another layer's directory as an import of that layer", () => {
    expect(
      check({
        "packages/kernel-api/src/index.ts": 'import "../../kernel/src/boot.ts";\n',
        "packages/kernel/src/boot.ts": 'import "../../kernel-api/src/index.ts";\n',
        "plugins/title/src/index.ts": 'import "../../../scripts/tool.ts";\n',
      }),
    ).toEqual([
      layer("packages/kernel-api/src/index.ts", 1, "../../kernel/src/boot.ts"),
      layer("plugins/title/src/index.ts", 1, "../../../scripts/tool.ts"),
    ]);
  });

  it("counts type-only imports, re-exports, dynamic imports, import types and loader calls", () => {
    const file = "packages/kernel-api/src/index.ts";
    expect(
      check({
        [file]:
          'import type { Loop } from "@usepico/kernel";\nexport * from "@usepico/loop";\nexport const late = () => import("@usepico/sqlite");\nexport type Wire = import("@usepico/transcript").Wire;\nexport const a = require("@usepico/kernel");\nexport const b = module.require("@usepico/loop");\nexport const c = import.meta.require("../../sqlite/src/db.ts");\nexport const d = module["require"]("@usepico/transcript");\n',
      }),
    ).toEqual([
      layer(file, 1, "@usepico/kernel"),
      layer(file, 2, "@usepico/loop"),
      layer(file, 3, "@usepico/sqlite"),
      layer(file, 4, "@usepico/transcript"),
      layer(file, 5, "@usepico/kernel"),
      layer(file, 6, "@usepico/loop"),
      layer(file, 7, "../../sqlite/src/db.ts"),
      layer(file, 8, "@usepico/transcript"),
    ]);
  });

  it("fails a pico package that belongs to no layer", () => {
    expect(check({ "plugins/title/src/index.ts": 'import "@usepico/agent";\n' })).toEqual([
      layer("plugins/title/src/index.ts", 1, "@usepico/agent"),
    ]);
  });

  it("fails a source file in a directory under packages/ or plugins/ that no layer owns", () => {
    const root = mkdtempSync(join(tmpdir(), "check-deps-"));
    roots.push(root);
    mkdirSync(join(root, "packages/foo/src"), { recursive: true });
    writeFileSync(join(root, "packages/foo/src/a.ts"), 'import "@usepico/kernel";\n');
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

  it("fails a source file directly in packages/ or plugins/, outside any package directory", () => {
    const root = mkdtempSync(join(tmpdir(), "check-deps-"));
    roots.push(root);
    const files = ["packages/utility.ts", "plugins/shared.tsx"];
    for (const file of files) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), "export {};\n");
    }
    expect(checkDeps(root, files)).toEqual([
      {
        kind: "noPackage",
        file: "packages/utility.ts",
        message:
          "packages/utility.ts sits directly in packages/, which holds only package directories; move it into one",
      },
      {
        kind: "noPackage",
        file: "plugins/shared.tsx",
        message:
          "plugins/shared.tsx sits directly in plugins/, which holds only package directories; move it into one",
      },
    ]);
  });
});

const violations = (kind: Violation["kind"], files: Record<string, string | object>) => {
  const root = mkdtempSync(join(tmpdir(), "check-deps-"));
  roots.push(root);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(
      join(root, path),
      typeof content === "string" ? content : JSON.stringify(content),
    );
  }
  return checkDeps(root, Object.keys(files))
    .filter((violation) => violation.kind === kind)
    .map(({ message }) => message);
};

describe("plugin-free rule", () => {
  const pluginReaches = (files: Record<string, string | object>) =>
    violations("pluginReach", files);
  const rule =
    "code under packages/runtime/ reaches no plugin (the plugin-free rule in scripts/check-deps.ts)";
  const daemonRule =
    "code under packages/daemon/ reaches no plugin (the plugin-free rule in scripts/check-deps.ts)";
  const workspace = {
    "plugins/server/package.json": {
      name: "@usepico/server",
      exports: { ".": "./src/index.ts", "./client": "./src/client.ts" },
    },
    "plugins/server/src/client.ts": "export {};\n",
    "plugins/server/src/index.ts": "export {};\n",
    "packages/daemon/package.json": {
      name: "@usepico/daemon",
      exports: { ".": "./src/index.ts", "./exit-code": "./src/exit-code.ts" },
    },
    "packages/daemon/src/index.ts": 'import "./builtins.ts";\n',
    "packages/daemon/src/builtins.ts": 'import "@usepico/host";\n',
    "packages/daemon/src/exit-code.ts": 'import "@usepico/host";\n',
    "packages/host/package.json": { name: "@usepico/host", exports: { ".": "./src/index.ts" } },
    "packages/host/src/index.ts": 'import * as Effect from "effect/Effect";\n',
  };

  it("fails runtime and daemon code that imports a plugin, by name, by path or as a type", () => {
    expect(
      pluginReaches({
        ...workspace,
        "packages/runtime/src/lifecycle/start.ts":
          'import * as Effect from "effect/Effect";\nimport { connect } from "@usepico/server/client";\nimport "../../../../plugins/server/src/client.ts";\nimport type { Server } from "@usepico/server";\n',
        "packages/daemon/src/builtins.ts": 'import server from "@usepico/server";\n',
      }),
    ).toEqual([
      `packages/daemon/src/builtins.ts:1 imports @usepico/server, which reaches @usepico/server (packages/daemon/src/builtins.ts -> @usepico/server): ${daemonRule}`,
      `packages/daemon/src/index.ts:1 imports ./builtins.ts, which reaches @usepico/server (packages/daemon/src/index.ts -> packages/daemon/src/builtins.ts -> @usepico/server): ${daemonRule}`,
      `packages/runtime/src/lifecycle/start.ts:2 imports @usepico/server/client, which reaches @usepico/server/client (packages/runtime/src/lifecycle/start.ts -> @usepico/server/client): ${rule}`,
      `packages/runtime/src/lifecycle/start.ts:3 imports ../../../../plugins/server/src/client.ts, which reaches plugins/server/src/client.ts (packages/runtime/src/lifecycle/start.ts -> plugins/server/src/client.ts): ${rule}`,
      `packages/runtime/src/lifecycle/start.ts:4 imports @usepico/server, which reaches @usepico/server (packages/runtime/src/lifecycle/start.ts -> @usepico/server): ${rule}`,
    ]);
  });

  it("fails runtime code that reaches a plugin through its own modules and the daemon, and names the chain", () => {
    expect(
      pluginReaches({
        ...workspace,
        "packages/daemon/src/builtins.ts": 'export * from "@usepico/server";\n',
        "packages/runtime/src/main.ts": 'import "./update/update.ts";\n',
        "packages/runtime/src/update/update.ts": 'export * from "@usepico/daemon";\n',
      }),
    ).toEqual([
      `packages/daemon/src/builtins.ts:1 imports @usepico/server, which reaches @usepico/server (packages/daemon/src/builtins.ts -> @usepico/server): ${daemonRule}`,
      `packages/daemon/src/index.ts:1 imports ./builtins.ts, which reaches @usepico/server (packages/daemon/src/index.ts -> packages/daemon/src/builtins.ts -> @usepico/server): ${daemonRule}`,
      `packages/runtime/src/main.ts:1 imports ./update/update.ts, which reaches @usepico/server (packages/runtime/src/main.ts -> packages/runtime/src/update/update.ts -> packages/daemon/src/index.ts -> packages/daemon/src/builtins.ts -> @usepico/server): ${rule}`,
      `packages/runtime/src/update/update.ts:1 imports @usepico/daemon, which reaches @usepico/server (packages/runtime/src/update/update.ts -> packages/daemon/src/index.ts -> packages/daemon/src/builtins.ts -> @usepico/server): ${rule}`,
    ]);
  });

  it("fails runtime code whose import loads a plugin under any export condition", () => {
    expect(
      pluginReaches({
        ...workspace,
        "packages/daemon/package.json": {
          name: "@usepico/daemon",
          exports: { "./entry": { types: "./src/safe.ts", default: "./src/bad.ts" } },
        },
        "packages/daemon/src/safe.ts": "export {};\n",
        "packages/daemon/src/bad.test.ts": 'import "@usepico/server/client";\n',
        "packages/daemon/src/bad.ts": 'import "./bad.test.ts";\n',
        "packages/runtime/src/lifecycle/start.ts": 'import "@usepico/daemon/entry";\n',
      }),
    ).toEqual([
      `packages/daemon/src/bad.ts:1 imports ./bad.test.ts, which reaches @usepico/server/client (packages/daemon/src/bad.ts -> packages/daemon/src/bad.test.ts -> @usepico/server/client): ${daemonRule}`,
      `packages/runtime/src/lifecycle/start.ts:1 imports @usepico/daemon/entry, which reaches @usepico/server/client (packages/runtime/src/lifecycle/start.ts -> packages/daemon/src/bad.ts -> packages/daemon/src/bad.test.ts -> @usepico/server/client): ${rule}`,
    ]);
  });

  it("passes runtime and daemon code that reaches packages without plugins, and their tests and test helpers that import a plugin's client", () => {
    expect(
      pluginReaches({
        ...workspace,
        "packages/runtime/src/lifecycle/status.ts":
          'import "@usepico/daemon/exit-code";\nimport "./start.ts";\n',
        "packages/runtime/src/lifecycle/start.ts": 'import * as Effect from "effect/Effect";\n',
        "packages/runtime/src/lifecycle/start.test.ts": 'import "@usepico/server/client";\n',
        "packages/runtime/src/update/update.ts": 'import "../lifecycle/status.ts";\n',
        "packages/runtime/src/main.ts":
          'import "@usepico/daemon";\nimport "./lifecycle/status.ts";\n',
        "packages/runtime/test/runtime-process.ts": 'import "@usepico/server/client";\n',
        "packages/daemon/src/launcher.test.ts": 'import "@usepico/server/client";\n',
      }),
    ).toEqual([]);
  });
});

describe("api rule", () => {
  const apiReaches = (files: Record<string, string | object>) => violations("apiReach", files);
  const rule =
    "a plugin's /api entry reaches only effect, @usepico/kernel-api, @usepico/ui/client and other plugins' /api entries, so a plugin that imports it bundles no other package (the api rule in scripts/check-deps.ts)";
  const models = {
    "plugins/models/package.json": {
      name: "@usepico/models",
      exports: { ".": "./src/index.ts", "./api": "./src/api.ts" },
    },
    "plugins/models/src/index.ts":
      'import { getBundledModel } from "@oh-my-pi/pi-catalog/models";\nimport "./api.ts";\n',
    "plugins/models/src/model.ts":
      'import * as Schema from "effect/Schema";\nimport type { Model } from "@oh-my-pi/pi-catalog/types";\n',
  };

  it("fails an /api entry that reaches another package, through its own modules too and by type-only imports and re-exports, naming the chain", () => {
    expect(
      apiReaches({
        ...models,
        "plugins/models/src/api.ts":
          'import { Action } from "@usepico/kernel-api";\nimport { ModelRef } from "./model.ts";\nexport { inCatalog } from "./in-catalog.ts";\nexport type { Api } from "@oh-my-pi/pi-ai/types";\n',
        "plugins/models/src/in-catalog.ts":
          'import * as Effect from "effect/Effect";\nexport const pi = () => import("./pi.ts");\nimport "@usepico/loop";\n',
        "plugins/models/src/pi.ts":
          'import { getBundledModel } from "@oh-my-pi/pi-catalog/models";\nimport "node:fs";\n',
      }),
    ).toEqual([
      `plugins/models/src/api.ts:4 imports @oh-my-pi/pi-ai/types, which plugins/models/src/api.ts reaches (plugins/models/src/api.ts -> @oh-my-pi/pi-ai/types): ${rule}`,
      `plugins/models/src/model.ts:2 imports @oh-my-pi/pi-catalog/types, which plugins/models/src/api.ts reaches (plugins/models/src/api.ts -> plugins/models/src/model.ts -> @oh-my-pi/pi-catalog/types): ${rule}`,
      `plugins/models/src/in-catalog.ts:3 imports @usepico/loop, which plugins/models/src/api.ts reaches (plugins/models/src/api.ts -> plugins/models/src/in-catalog.ts -> @usepico/loop): ${rule}`,
      `plugins/models/src/pi.ts:1 imports @oh-my-pi/pi-catalog/models, which plugins/models/src/api.ts reaches (plugins/models/src/api.ts -> plugins/models/src/in-catalog.ts -> plugins/models/src/pi.ts -> @oh-my-pi/pi-catalog/models): ${rule}`,
      `plugins/models/src/pi.ts:2 imports node:fs, which plugins/models/src/api.ts reaches (plugins/models/src/api.ts -> plugins/models/src/in-catalog.ts -> plugins/models/src/pi.ts -> node:fs): ${rule}`,
    ]);
  });

  it("fails an /api entry that imports the /api entry of a package outside plugins/", () => {
    expect(
      apiReaches({ ...models, "plugins/models/src/api.ts": 'import "@usepico/host/api";\n' }),
    ).toEqual([
      `plugins/models/src/api.ts:1 imports @usepico/host/api, which plugins/models/src/api.ts reaches (plugins/models/src/api.ts -> @usepico/host/api): ${rule}`,
    ]);
  });

  it("follows an /api entry through the JavaScript modules it imports", () => {
    expect(
      apiReaches({
        ...models,
        "plugins/models/src/api.ts": 'export { bridge } from "./bridge.js";\n',
        "plugins/models/src/bridge.js":
          'export { native as bridge } from "@oh-my-pi/pi-natives";\n',
      }),
    ).toEqual([
      `plugins/models/src/bridge.js:1 imports @oh-my-pi/pi-natives, which plugins/models/src/api.ts reaches (plugins/models/src/api.ts -> plugins/models/src/bridge.js -> @oh-my-pi/pi-natives): ${rule}`,
    ]);
  });

  it("passes an /api entry that imports @usepico/ui/client for its UI contracts, and fails one that imports another entry of pico/ui", () => {
    expect(
      apiReaches({
        ...models,
        "plugins/models/src/api.ts": 'import { UiPlugin } from "@usepico/ui/client";\n',
      }),
    ).toEqual([]);
    expect(
      apiReaches({
        ...models,
        "plugins/models/src/api.ts": 'import "@usepico/ui/client-extra";\nimport "@usepico/ui";\n',
      }),
    ).toEqual([
      `plugins/models/src/api.ts:1 imports @usepico/ui/client-extra, which plugins/models/src/api.ts reaches (plugins/models/src/api.ts -> @usepico/ui/client-extra): ${rule}`,
      `plugins/models/src/api.ts:2 imports @usepico/ui, which plugins/models/src/api.ts reaches (plugins/models/src/api.ts -> @usepico/ui): ${rule}`,
    ]);
  });

  it("passes an /api entry that reaches only effect, @usepico/kernel-api, its own modules and other plugins' /api entries, and checks each of those entries as its own", () => {
    const loop = {
      "plugins/loop/package.json": {
        name: "@usepico/loop",
        exports: { ".": "./src/index.ts", "./api": "./src/api.ts" },
      },
      "plugins/loop/src/index.ts": 'import "@oh-my-pi/pi-ai";\n',
      "plugins/loop/src/api.ts":
        'import * as Schema from "effect/Schema";\nimport { Plugin } from "@usepico/kernel-api/plugin";\nimport { ModelRef } from "@usepico/models/api";\nimport "./entry.ts";\n',
      "plugins/loop/src/entry.ts": 'import * as Option from "effect/Option";\n',
    };
    expect(
      apiReaches({
        ...models,
        ...loop,
        "plugins/models/src/api.ts": 'import { ModelRef } from "./model.ts";\n',
        "plugins/models/src/model.ts": 'import * as Schema from "effect/Schema";\n',
      }),
    ).toEqual([]);
    expect(
      apiReaches({
        ...models,
        ...loop,
        "plugins/models/src/api.ts": 'import "@oh-my-pi/pi-utils";\n',
      }),
    ).toEqual([
      `plugins/models/src/api.ts:1 imports @oh-my-pi/pi-utils, which plugins/models/src/api.ts reaches (plugins/models/src/api.ts -> @oh-my-pi/pi-utils): ${rule}`,
    ]);
  });
});
