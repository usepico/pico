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
  "plugins/ui/page/package.json": {
    name: "@usepico/ui-page",
    exports: {
      "./front-end": "./src/service/front-end.ts",
      "./testing": "./src/testing/index.ts",
    },
  },
  "plugins/ui/mobile/package.json": {
    name: "@usepico/ui-mobile",
    exports: { "./stack": "./src/page/stack/stack.ts" },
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
      `plugins/ui/desktop/src/page/page.ts:1 imports @usepico/kernel: it is layer kernel, and layer desktop imports only page, plugins' exported entries, page-build, daemon, host-mark ${table}`,
      `plugins/ui/src/index.ts:1 imports @usepico/server/protocol: a plugin reaches another plugin only through its /api entry, @usepico/server/api ${table}`,
    ]);
  });
});

const relays = {
  "packages/device-channel/package.json": {
    name: "@usepico/device-channel",
    exports: { ".": "./src/index.ts" },
  },
  "packages/relay-channel/package.json": {
    name: "@usepico/relay-channel",
    exports: { ".": "./src/route.ts" },
  },
  "packages/relay-service/package.json": {
    name: "@usepico/relay-service",
    exports: { "./local": "./src/local.ts" },
  },
};

describe("mobile layer", () => {
  it("passes the phone app importing the entries pico/server and the shared front end export, and its tests importing the kernel", () => {
    expect(
      messages({
        ...server,
        "plugins/ui/mobile/src/page/phone.ts":
          'import "@usepico/server/protocol";\nimport "@usepico/ui-page/front-end";\n',
        "plugins/ui/mobile/src/page/phone.test.ts":
          'import "@usepico/kernel/testing";\nimport "@usepico/ui-mobile/stack";\n',
      }),
    ).toEqual([]);
  });

  it("fails the phone app importing the desktop app or the kernel, and the desktop app importing the phone app", () => {
    const only = (layer: string, more = "") =>
      `layer ${layer} imports only page, plugins' exported entries${more} ${table}`;
    const mobile = only("mobile", ", relay-channel, page-build, daemon, host-mark");
    expect(
      messages({
        ...server,
        "plugins/ui/mobile/src/page/page.ts":
          'import "@usepico/kernel";\nimport "@usepico/ui-desktop/api";\n',
        "plugins/ui/desktop/src/page/page.ts": 'import "@usepico/ui-mobile/stack";\n',
      }),
    ).toEqual([
      `plugins/ui/desktop/src/page/page.ts:1 imports @usepico/ui-mobile/stack: it is layer mobile, and ${only("desktop", ", page-build, daemon, host-mark")}`,
      `plugins/ui/mobile/src/page/page.ts:1 imports @usepico/kernel: it is layer kernel, and ${mobile}`,
      `plugins/ui/mobile/src/page/page.ts:2 imports @usepico/ui-desktop/api: it is layer desktop, and ${mobile}`,
    ]);
  });
});

describe("the relay in the page and mobile layers", () => {
  it("passes both importing @usepico/relay-channel, and their tests importing @usepico/relay-service, which their code may not, and fails the desktop app importing either", () => {
    const [channel, service] = [
      'import "@usepico/relay-channel";\n',
      'import "@usepico/relay-service/local";\n',
    ];
    const only = (layer: string, imports: string) =>
      `and layer ${layer} imports only ${imports} ${table}`;
    expect(
      messages({
        ...server,
        ...relays,
        "packages/device-channel/src/channel.ts": channel,
        "packages/relay-service/src/local.test.ts": 'import "@usepico/device-channel";\n',
        "plugins/ui/desktop/src/page/relay.test.ts": service,
        "plugins/ui/desktop/src/page/relay.ts": channel,
        "plugins/ui/mobile/src/page/pico.test.ts": service,
        "plugins/ui/mobile/src/page/pico.ts": channel,
        "plugins/ui/mobile/src/page/serve.ts": service,
        "plugins/ui/page/src/service/relay.test.ts": service,
        "plugins/ui/page/src/service/relay.ts": `${channel}import "@usepico/device-channel";\n`,
        "plugins/ui/page/src/service/serve.ts": service,
      }),
    ).toEqual([
      `packages/device-channel/src/channel.ts:1 imports @usepico/relay-channel: it is layer relay-channel, and layer device-channel imports no other pico package ${table}`,
      `plugins/ui/desktop/src/page/relay.test.ts:1 imports @usepico/relay-service/local: it is layer relay-service, ${only("desktop", "page, plugins' exported entries, page-build, daemon, host-mark")}`,
      `plugins/ui/desktop/src/page/relay.ts:1 imports @usepico/relay-channel: it is layer relay-channel, ${only("desktop", "page, plugins' exported entries, page-build, daemon, host-mark")}`,
      `plugins/ui/mobile/src/page/serve.ts:1 imports @usepico/relay-service/local: it is layer relay-service, ${only("mobile", "page, plugins' exported entries, relay-channel, page-build, daemon, host-mark")}`,
      `plugins/ui/page/src/service/serve.ts:1 imports @usepico/relay-service/local: it is layer relay-service, ${only("page", "plugins' exported entries, device-channel, relay-channel, page-build")}`,
    ]);
  });
});

describe("page layer", () => {
  it("passes the shared front end importing any entry pico/server exports, its tests and its src/testing/ importing the kernel, and the desktop app importing the entries it exports", () => {
    expect(
      messages({
        ...server,
        "plugins/ui/page/src/service/loopback.ts": 'import "@usepico/server/protocol";\n',
        "plugins/ui/page/src/service/daemon.test.ts":
          'import "@usepico/kernel";\nimport "@usepico/ui-page/front-end";\nimport "@usepico/ui-page/testing";\n',
        "plugins/ui/page/src/testing/index.ts":
          'import "@usepico/kernel";\nimport "@usepico/kernel/testing";\n',
        "plugins/ui/desktop/src/page/window.ts": 'import "@usepico/ui-page/front-end";\n',
        "plugins/ui/desktop/test/daemon.ts": 'import "@usepico/ui-page/testing";\n',
      }),
    ).toEqual([]);
  });

  it("fails the shared front end importing the desktop app, in code or in a test, or the kernel in code", () => {
    const only = `layer page imports only plugins' exported entries, device-channel, relay-channel, page-build ${table}`;
    expect(
      messages({
        ...server,
        "plugins/ui/page/src/roots.ts": 'import "@usepico/ui-desktop/api";\n',
        "plugins/ui/page/src/service/daemon.test.ts": 'import "@usepico/ui-desktop/api";\n',
        "plugins/ui/page/src/theme.ts": 'import "../../desktop/src/page/api.ts";\n',
        "plugins/ui/page/src/worker.ts": 'import "@usepico/kernel";\n',
      }),
    ).toEqual([
      `plugins/ui/page/src/roots.ts:1 imports @usepico/ui-desktop/api: it is layer desktop, and ${only}`,
      `plugins/ui/page/src/service/daemon.test.ts:1 imports @usepico/ui-desktop/api: it is layer desktop, and ${only}`,
      `plugins/ui/page/src/theme.ts:1 imports ../../desktop/src/page/api.ts: it is layer desktop, and ${only}`,
      `plugins/ui/page/src/worker.ts:1 imports @usepico/kernel: it is layer kernel, and ${only}`,
    ]);
  });

  it("fails the desktop app importing a file of the shared front end that it does not export, and a plugin importing any", () => {
    expect(
      messages({
        ...server,
        "plugins/ui/page/src/service/front-end.ts": "export {};\n",
        "plugins/ui/desktop/src/page/window.ts":
          'import "../../../page/src/service/front-end.ts";\n',
        "plugins/files-tools/src/index.ts": 'import "@usepico/ui-page/front-end";\n',
      }),
    ).toEqual([
      `plugins/files-tools/src/index.ts:1 imports @usepico/ui-page/front-end: it is layer page, and layer plugin imports only kernel-api, sqlite, fts, time-text, ulid, highlight, device-channel, relay-channel, other plugins' /api entries, daemon ${table}`,
      `plugins/ui/desktop/src/page/window.ts:1 imports ../../../page/src/service/front-end.ts: it is not an entry that plugins/ui/page/package.json exports, and layer desktop imports only page, plugins' exported entries, page-build, daemon, host-mark ${table}`,
    ]);
  });
});

describe("desktop-only rule", () => {
  const rule =
    "only code under plugins/ui/desktop/ uses electron and dockview (the owner table in scripts/imports/package-owners.ts)";
  const databaseRule =
    "only code under plugins/ui/page/ uses @effect/sql-sqlite-wasm and @effect/wa-sqlite (the owner table in scripts/imports/package-owners.ts)";

  it("fails a plugin, a package or a script that imports electron or the browser database, or depends on them", () => {
    expect(
      messages({
        "plugins/ui/package.json": { name: "@usepico/ui", dependencies: { electron: "1.0.0" } },
        "plugins/ui/src/index.ts": 'import { app } from "electron";\nexport const a = app;\n',
        "plugins/files-tools/src/db.ts":
          'import * as SqliteClient from "@effect/sql-sqlite-wasm/SqliteClient";\nexport type A = typeof SqliteClient;\n',
        "packages/kernel/package.json": {
          name: "@usepico/kernel",
          devDependencies: { "@effect/wa-sqlite": "0.1.2" },
        },
        "scripts/build.ts": 'export const late = () => import("electron");\n',
      }),
    ).toEqual([
      `packages/kernel/package.json depends on @effect/wa-sqlite: ${databaseRule}`,
      `plugins/files-tools/src/db.ts:1 imports @effect/sql-sqlite-wasm/SqliteClient: ${databaseRule}`,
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
          devDependencies: { electron: "45.8.2" },
        },
        "plugins/ui/desktop/src/main/main.ts":
          'import { app } from "electron";\nexport const a = app;\n',
        "plugins/ui/desktop/scripts/start.ts":
          'import electron from "electron";\nexport const e = electron;\n',
      }),
    ).toEqual([]);
  });

  it("passes the shared front end depending on and importing the browser database, and the desktop app importing dockview", () => {
    expect(
      messages({
        "plugins/ui/page/package.json": {
          name: "@usepico/ui-page",
          dependencies: { "@effect/sql-sqlite-wasm": "4.2.0", "@effect/wa-sqlite": "0.1.2" },
        },
        "plugins/ui/page/src/worker.ts":
          'import * as OpfsWorker from "@effect/sql-sqlite-wasm/OpfsWorker";\nexport const w = OpfsWorker;\n',
        "plugins/ui/desktop/src/page/layout/space.ts": 'import "dockview";\n',
      }),
    ).toEqual([]);
  });

  it("fails the desktop app using the browser database, the shared front end using electron or dockview, and a plugin using dockview", () => {
    expect(
      messages({
        "plugins/files-tools/src/dock.ts": 'import "dockview";\n',
        "plugins/ui/desktop/src/page/db.ts":
          'import "@effect/sql-sqlite-wasm/SqliteClient";\nimport "@effect/wa-sqlite";\n',
        "plugins/ui/page/src/roots.ts": 'import "dockview";\nimport "electron";\n',
      }),
    ).toEqual([
      `plugins/files-tools/src/dock.ts:1 imports dockview: ${rule}`,
      `plugins/ui/desktop/src/page/db.ts:1 imports @effect/sql-sqlite-wasm/SqliteClient: ${databaseRule}`,
      `plugins/ui/desktop/src/page/db.ts:2 imports @effect/wa-sqlite: ${databaseRule}`,
      `plugins/ui/page/src/roots.ts:1 imports dockview: ${rule}`,
      `plugins/ui/page/src/roots.ts:2 imports electron: ${rule}`,
    ]);
  });
});

describe("mobile-only rule", () => {
  const rule =
    "only code under plugins/ui/mobile/ uses @capacitor (the owner table in scripts/imports/package-owners.ts)";
  const desktopRule =
    "only code under plugins/ui/desktop/ uses electron and dockview (the owner table in scripts/imports/package-owners.ts)";

  it("passes the phone app depending on and importing Capacitor", () => {
    expect(
      messages({
        "plugins/ui/mobile/package.json": {
          name: "@usepico/ui-mobile",
          dependencies: { "@capacitor/core": "9.2.1", "@capacitor/ios": "9.2.1" },
        },
        "plugins/ui/mobile/src/page/page.ts": 'import "@capacitor/core";\n',
      }),
    ).toEqual([]);
  });

  it("fails the phone app using electron or dockview, and the desktop app, the shared front end or a UI plugin using Capacitor", () => {
    expect(
      messages({
        "plugins/ui/mobile/src/page/page.ts": 'import "electron";\nimport "dockview";\n',
        "plugins/ui/desktop/package.json": {
          name: "@usepico/ui-desktop",
          dependencies: { "@capacitor/core": "9.2.1" },
        },
        "plugins/ui/desktop/src/page/page.ts": 'import "@capacitor/core";\n',
        "plugins/ui/page/src/roots.ts": 'import "@capacitor/core";\n',
        "plugins/todo-ui/src/ui.ts": 'import "@capacitor/keyboard";\n',
      }),
    ).toEqual([
      `plugins/todo-ui/src/ui.ts:1 imports @capacitor/keyboard: ${rule}`,
      `plugins/ui/desktop/package.json depends on @capacitor/core: ${rule}`,
      `plugins/ui/desktop/src/page/page.ts:1 imports @capacitor/core: ${rule}`,
      `plugins/ui/mobile/src/page/page.ts:1 imports electron: ${desktopRule}`,
      `plugins/ui/mobile/src/page/page.ts:2 imports dockview: ${desktopRule}`,
      `plugins/ui/page/src/roots.ts:1 imports @capacitor/core: ${rule}`,
    ]);
  });
});

describe("ui rule", () => {
  const uiRule =
    "a plugin's ./ui entry and the window's views reach pico/server only through Daemon from @usepico/ui/client and keep their data in Query and Command services, and a view imports no entry of @usepico/ui-page but @usepico/ui-page/api; the service/ code of plugins/ui/page, plugins/ui/desktop and plugins/ui/mobile owns the connection, the worker and the device database (the ui rule in scripts/check-deps.ts)";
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

  it("fails a view of the phone app that imports its service, and a plugin's ./ui entry that imports the phone app", () => {
    const view = "plugins/ui/mobile/src/page/view/status.ts";
    const todo = "plugins/ui/test/fixtures/todo/src/ui.ts";
    expect(
      messages({
        ...uiPackages,
        "plugins/ui/mobile/package.json": {
          name: "@usepico/ui-mobile",
          exports: { "./front-end": "./src/page/service/front-end.ts" },
        },
        "plugins/ui/mobile/src/page/service/front-end.ts": "export const front = 1;\n",
        [view]: 'import "../service/front-end.ts";\n',
        [todo]: 'import "@usepico/ui-mobile/front-end";\n',
      }).filter((message) => message.endsWith(uiRule)),
    ).toEqual([
      `${view}:1 imports ../service/front-end.ts, which ${view} reaches (${view} -> ../service/front-end.ts): ${uiRule}`,
      `${todo}:1 imports @usepico/ui-mobile/front-end, which ${todo} reaches (${todo} -> @usepico/ui-mobile/front-end): ${uiRule}`,
    ]);
  });

  it("lets a view of the desktop app or the shared front end import the shared queries and no other entry of @usepico/ui-page, and a plugin's ./ui entry import none", () => {
    const desktopView = "plugins/ui/desktop/src/page/view/shell.ts";
    const pageView = "plugins/ui/page/src/view/problem.ts";
    const todo = "plugins/ui/test/fixtures/todo/src/ui.ts";
    expect(
      messages({
        ...uiPackages,
        "plugins/ui/page/package.json": {
          name: "@usepico/ui-page",
          exports: { "./api": "./src/api.ts", "./front-end": "./src/service/front-end.ts" },
        },
        "plugins/ui/page/src/api.ts": 'import * as Query from "effect/ui/Query";\n',
        "plugins/ui/page/src/service/front-end.ts": "export const front = 1;\n",
        [desktopView]:
          'import "@usepico/ui-page/api";\nimport "../api.ts";\nimport "@usepico/ui-page/front-end";\n',
        [pageView]: 'import "../api.ts";\nimport "../service/front-end.ts";\n',
        [todo]: 'import "@usepico/ui-page/api";\n',
      }),
    ).toEqual([
      `${todo}:1 imports @usepico/ui-page/api: it is layer page, and layer plugin imports only kernel-api, sqlite, fts, time-text, ulid, highlight, device-channel, relay-channel, other plugins' /api entries, daemon ${table}`,
      `${desktopView}:3 imports @usepico/ui-page/front-end, which ${desktopView} reaches (${desktopView} -> @usepico/ui-page/front-end): ${uiRule}`,
      `${pageView}:2 imports ../service/front-end.ts, which ${pageView} reaches (${pageView} -> ../service/front-end.ts): ${uiRule}`,
      `${todo}:1 imports @usepico/ui-page/api, which ${todo} reaches (${todo} -> @usepico/ui-page/api): ${uiRule}`,
    ]);
  });
});
