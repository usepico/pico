import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkDeps } from "./check-deps.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const violations = (files: Record<string, string | object>) => {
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
    .filter((violation) => violation.kind === "pluginReach")
    .map(({ message }) => message);
};

describe("plugin-free rule", () => {
  const pluginReaches = violations;
  const rule =
    "code under packages/runtime/ reaches no plugin but @usepico/server/client, @usepico/devices/api, and @usepico/settings/api (the plugin-free rule in scripts/check-deps.ts)";
  const daemonRule =
    "code under packages/daemon/ reaches no plugin (the plugin-free rule in scripts/check-deps.ts)";
  const workspace = {
    "plugins/server/package.json": {
      name: "@usepico/server",
      exports: { ".": "./src/index.ts", "./client": "./src/client.ts" },
    },
    "plugins/server/src/client.ts": "export {};\n",
    "plugins/devices/package.json": {
      name: "@usepico/devices",
      exports: { ".": "./src/index.ts", "./api": "./src/api.ts", "./testing": "./src/testing.ts" },
    },
    "plugins/devices/src/api.ts": "export {};\n",
    "plugins/devices/src/index.ts": "export {};\n",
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
        "packages/daemon/src/bad.test.ts": 'import "@usepico/server";\n',
        "packages/daemon/src/bad.ts": 'import "./bad.test.ts";\n',
        "packages/runtime/src/lifecycle/start.ts": 'import "@usepico/daemon/entry";\n',
      }),
    ).toEqual([
      `packages/daemon/src/bad.ts:1 imports ./bad.test.ts, which reaches @usepico/server (packages/daemon/src/bad.ts -> packages/daemon/src/bad.test.ts -> @usepico/server): ${daemonRule}`,
      `packages/runtime/src/lifecycle/start.ts:1 imports @usepico/daemon/entry, which reaches @usepico/server (packages/runtime/src/lifecycle/start.ts -> packages/daemon/src/bad.ts -> packages/daemon/src/bad.test.ts -> @usepico/server): ${rule}`,
    ]);
  });

  it("passes runtime code that reaches @usepico/server/client and @usepico/devices/api, through its own modules too, and fails the daemon and every other entry of those plugins", () => {
    expect(
      pluginReaches({
        ...workspace,
        "packages/runtime/src/main.ts": 'import("./pair/pair.ts");\n',
        "packages/runtime/src/pair/pair.ts":
          'import { connect } from "@usepico/server/client";\nimport { DevicesApi } from "@usepico/devices/api";\n',
      }),
    ).toEqual([]);
    expect(
      pluginReaches({
        ...workspace,
        "packages/daemon/src/builtins.ts": 'import "@usepico/devices/api";\n',
        "packages/runtime/src/pair/pair.ts":
          'import "@usepico/devices";\nimport "@usepico/devices/testing";\nimport "@usepico/server/client/extra";\n',
      }),
    ).toEqual([
      `packages/daemon/src/builtins.ts:1 imports @usepico/devices/api, which reaches @usepico/devices/api (packages/daemon/src/builtins.ts -> @usepico/devices/api): ${daemonRule}`,
      `packages/daemon/src/index.ts:1 imports ./builtins.ts, which reaches @usepico/devices/api (packages/daemon/src/index.ts -> packages/daemon/src/builtins.ts -> @usepico/devices/api): ${daemonRule}`,
      `packages/runtime/src/pair/pair.ts:1 imports @usepico/devices, which reaches @usepico/devices (packages/runtime/src/pair/pair.ts -> @usepico/devices): ${rule}`,
      `packages/runtime/src/pair/pair.ts:2 imports @usepico/devices/testing, which reaches @usepico/devices/testing (packages/runtime/src/pair/pair.ts -> @usepico/devices/testing): ${rule}`,
      `packages/runtime/src/pair/pair.ts:3 imports @usepico/server/client/extra, which reaches @usepico/server/client/extra (packages/runtime/src/pair/pair.ts -> @usepico/server/client/extra): ${rule}`,
    ]);
  });

  it("passes runtime and daemon code that reaches packages without plugins, and their tests and test helpers that import a plugin's client", () => {
    expect(
      pluginReaches({
        ...workspace,
        "packages/runtime/src/lifecycle/status.ts":
          'import "@usepico/daemon/exit-code";\nimport "./start.ts";\n',
        "packages/runtime/src/lifecycle/start.ts": 'import * as Effect from "effect/Effect";\n',
        "packages/runtime/src/lifecycle/start.test.ts": 'import "@usepico/server";\n',
        "packages/runtime/src/update/update.ts": 'import "../lifecycle/status.ts";\n',
        "packages/runtime/src/main.ts":
          'import "@usepico/daemon";\nimport "./lifecycle/status.ts";\n',
        "packages/runtime/test/runtime-process.ts": 'import "@usepico/server";\n',
        "packages/daemon/src/launcher.test.ts": 'import "@usepico/server";\n',
      }),
    ).toEqual([]);
  });
});
