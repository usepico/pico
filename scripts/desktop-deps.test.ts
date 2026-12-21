import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkDeps } from "./check-deps.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const messages = (files: Record<string, string | object>) => {
  const root = mkdtempSync(join(tmpdir(), "desktop-deps-"));
  roots.push(root);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(
      join(root, path),
      typeof content === "string" ? content : JSON.stringify(content),
    );
  }
  return checkDeps(root, Object.keys(files)).map(({ message }) => message);
};

const server = {
  "plugins/server/package.json": {
    name: "@usepico/server",
    exports: { ".": "./src/index.ts", "./api": "./src/api.ts", "./protocol": "./src/portable.ts" },
  },
  "packages/kernel/package.json": {
    name: "@usepico/kernel",
    exports: { ".": "./src/index.ts", "./testing": "./src/testing/index.ts" },
  },
  "plugins/ui/desktop/package.json": {
    name: "@usepico/ui-desktop",
    exports: { "./api": "./src/page/api.ts" },
  },
};

const table = "(the layer table in scripts/check-deps.ts)";

describe("desktop layer", () => {
  it("passes the desktop app importing any entry pico/server exports, and its tests importing the kernel, its own exports and pico/server", () => {
    expect(
      messages({
        ...server,
        "plugins/ui/desktop/src/page/service/daemon.ts":
          'import "@usepico/server/protocol";\nimport "../api.ts";\n',
        "plugins/ui/desktop/src/page/daemon.test.ts":
          'import "@usepico/kernel";\nimport "@usepico/kernel/testing";\nimport "@usepico/server";\nimport "@usepico/ui-desktop/api";\n',
      }),
    ).toEqual([]);
  });

  it("fails desktop code importing the kernel, and reads plugins/ui/desktop as its own package, not as the plugin plugins/ui", () => {
    expect(
      messages({
        ...server,
        "plugins/ui/desktop/src/page/page.ts": 'import "@usepico/kernel";\n',
        "plugins/ui/src/index.ts": 'import "@usepico/server/protocol";\n',
      }),
    ).toEqual([
      `plugins/ui/desktop/src/page/page.ts:1 imports @usepico/kernel: it is layer kernel, and layer desktop imports only plugins' exported entries ${table}`,
      `plugins/ui/src/index.ts:1 imports @usepico/server/protocol: a plugin reaches another plugin only through its /api entry, @usepico/server/api ${table}`,
    ]);
  });
});

describe("desktop-only rule", () => {
  const rule =
    "only code under plugins/ui/desktop/ uses electron, @effect/sql-sqlite-wasm and @effect/wa-sqlite (the desktop-only rule in scripts/check-deps.ts)";

  it("fails a plugin, a package or a script that imports electron or the browser database, or depends on them", () => {
    expect(
      messages({
        "plugins/ui/package.json": { name: "@usepico/ui", dependencies: { electron: "1.0.0" } },
        "plugins/ui/src/index.ts": 'import { app } from "electron";\nexport const a = app;\n',
        "plugins/files/src/db.ts":
          'import * as SqliteClient from "@effect/sql-sqlite-wasm/SqliteClient";\nexport type A = typeof SqliteClient;\n',
        "packages/kernel/package.json": {
          name: "@usepico/kernel",
          devDependencies: { "@effect/wa-sqlite": "0.1.2" },
        },
        "scripts/build.ts": 'export const late = () => import("electron");\n',
      }),
    ).toEqual([
      `packages/kernel/package.json depends on @effect/wa-sqlite: ${rule}`,
      `plugins/files/src/db.ts:1 imports @effect/sql-sqlite-wasm/SqliteClient: ${rule}`,
      `plugins/ui/package.json depends on electron: ${rule}`,
      `plugins/ui/src/index.ts:1 imports electron: ${rule}`,
      `scripts/build.ts:1 imports electron: ${rule}`,
    ]);
  });

  it("passes the desktop app depending on and importing them", () => {
    expect(
      messages({
        "plugins/ui/desktop/package.json": {
          name: "@usepico/ui-desktop",
          dependencies: { "@effect/sql-sqlite-wasm": "4.2.0", "@effect/wa-sqlite": "0.1.2" },
          devDependencies: { electron: "45.8.2" },
        },
        "plugins/ui/desktop/src/main/main.ts":
          'import { app } from "electron";\nexport const a = app;\n',
        "plugins/ui/desktop/scripts/start.ts":
          'import electron from "electron";\nexport const e = electron;\n',
        "plugins/ui/desktop/src/page/worker.ts":
          'import * as OpfsWorker from "@effect/sql-sqlite-wasm/OpfsWorker";\nexport const w = OpfsWorker;\n',
      }),
    ).toEqual([]);
  });
});

describe("ui rule", () => {
  const uiRule =
    "a plugin's ./ui entry and the window's views reach pico/server only through Daemon from @usepico/ui/client and keep their data in Query and Command services; the window's page/service/ code owns the connection, the worker and the device database (the ui rule in scripts/check-deps.ts)";
  const uiPackages = {
    "plugins/ui/package.json": {
      name: "@usepico/ui",
      exports: { "./api": "./src/api.ts", "./client": "./src/client.ts" },
    },
    "plugins/ui/src/client.ts": 'export * from "./daemon.ts";\n',
    "plugins/ui/src/daemon.ts": 'import * as Context from "effect/Context";\nexport { Context };\n',
    "plugins/ui/test/fixtures/todo/package.json": {
      name: "@acme/todo",
      exports: { "./api": "./src/api.ts", "./ui": "./src/ui.ts" },
    },
    "plugins/ui/desktop/src/page/api.ts": 'import * as Query from "effect/ui/Query";\n',
    "plugins/ui/desktop/src/page/service/device-db.ts": "export const db = 1;\n",
  };

  it("passes a plugin's ./ui entry and the window's views that reach pico/server through Daemon and the window's queries", () => {
    expect(
      messages({
        ...uiPackages,
        "plugins/ui/test/fixtures/todo/src/ui.ts":
          'import { Daemon } from "@usepico/ui/client";\nimport "./api.ts";\n',
        "plugins/ui/test/fixtures/todo/src/api.ts": 'import * as Schema from "effect/Schema";\n',
        "plugins/ui/desktop/src/page/view/shell.ts":
          'import "../api.ts";\nimport "./problem.ts";\n',
        "plugins/ui/desktop/src/page/view/problem.ts":
          'import * as Html from "effect/ui/html/Html";\n',
      }),
    ).toEqual([]);
  });

  it("passes a plugin of its own that imports Daemon from @usepico/ui/client, and still fails one that imports another entry of pico/ui", () => {
    expect(
      messages({
        ...uiPackages,
        "plugins/notes/package.json": {
          name: "@usepico/notes",
          exports: { ".": "./src/index.ts", "./ui": "./src/ui.ts" },
        },
        "plugins/notes/src/ui.ts": 'import { Daemon } from "@usepico/ui/client";\n',
        "plugins/notes/src/index.ts": 'import "@usepico/ui";\n',
      }),
    ).toEqual([
      `plugins/notes/src/index.ts:1 imports @usepico/ui: a plugin reaches another plugin only through its /api entry, @usepico/ui/api, and pico/ui also through @usepico/ui/client ${table}`,
    ]);
  });

  it("fails a plugin's ./ui entry or a view of the window that reaches a package.json imports alias, which the rule does not follow", () => {
    expect(
      messages({
        ...uiPackages,
        "plugins/ui/test/fixtures/todo/package.json": {
          name: "@acme/todo",
          exports: { "./ui": "./src/ui.ts" },
          imports: { "#socket": "./src/net.ts" },
        },
        "plugins/ui/test/fixtures/todo/src/ui.ts": 'import "./helper.ts";\n',
        "plugins/ui/test/fixtures/todo/src/helper.ts": 'export * from "#socket";\n',
        "plugins/ui/test/fixtures/todo/src/net.ts": 'export * from "effect/socket/Socket";\n',
      }),
    ).toEqual([
      `plugins/ui/test/fixtures/todo/src/helper.ts:1 imports #socket, which plugins/ui/test/fixtures/todo/src/ui.ts reaches (plugins/ui/test/fixtures/todo/src/ui.ts -> plugins/ui/test/fixtures/todo/src/helper.ts -> #socket): the ui rule does not follow package.json "imports" aliases, so a plugin's ./ui entry and the window's views import their modules by relative path or package name (the ui rule in scripts/check-deps.ts)`,
    ]);
  });

  it("fails a plugin's ./ui entry or a view of the window that reaches the device database, the socket or the window's services through a module of its own", () => {
    expect(
      messages({
        ...uiPackages,
        "plugins/ui/test/fixtures/todo/src/ui.ts": 'import "./store.ts";\nimport "./net.ts";\n',
        "plugins/ui/test/fixtures/todo/src/store.ts":
          'export * from "effect/persistence/KeyValueStore";\n',
        "plugins/ui/test/fixtures/todo/src/net.ts": 'import "effect/socket/Socket";\n',
        "plugins/ui/desktop/src/page/view/shell.ts": 'import "./helper.ts";\n',
        "plugins/ui/desktop/src/page/view/helper.ts": 'import "../service/device-db.ts";\n',
      }),
    ).toEqual([
      `plugins/ui/desktop/src/page/view/helper.ts:1 imports ../service/device-db.ts, which plugins/ui/desktop/src/page/view/helper.ts reaches (plugins/ui/desktop/src/page/view/helper.ts -> ../service/device-db.ts): ${uiRule}`,
      `plugins/ui/test/fixtures/todo/src/store.ts:1 imports effect/persistence/KeyValueStore, which plugins/ui/test/fixtures/todo/src/ui.ts reaches (plugins/ui/test/fixtures/todo/src/ui.ts -> plugins/ui/test/fixtures/todo/src/store.ts -> effect/persistence/KeyValueStore): ${uiRule}`,
      `plugins/ui/test/fixtures/todo/src/net.ts:1 imports effect/socket/Socket, which plugins/ui/test/fixtures/todo/src/ui.ts reaches (plugins/ui/test/fixtures/todo/src/ui.ts -> plugins/ui/test/fixtures/todo/src/net.ts -> effect/socket/Socket): ${uiRule}`,
    ]);
  });
});
