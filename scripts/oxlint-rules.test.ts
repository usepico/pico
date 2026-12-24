import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";

const repo = join(import.meta.dirname, "..");
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

// Runs oxlint with the repo's .oxlintrc.json over the given files and returns one
// "<file>:<line> [<restricted name>] <rule>" line per problem, ordered by file and line.
const lint = (files: Record<string, string>): readonly string[] => {
  const root = mkdtempSync(join(tmpdir(), "oxlint-rules-"));
  roots.push(root);
  copyFileSync(join(repo, ".oxlintrc.json"), join(root, ".oxlintrc.json"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const result = Bun.spawnSync([join(repo, "node_modules", ".bin", "oxlint"), "-f", "unix"], {
    cwd: root,
  });
  return result.stdout
    .toString()
    .split("\n")
    .flatMap((line) => {
      const match = /^(.+?):(\d+):\d+: (?:'([^']+)' )?.*\[\w+\/(.+)\]$/u.exec(line);
      if (match === null) return [];
      const [, file = "", row = "", name, rule = ""] = match;
      return [
        {
          file,
          row: Number(row),
          text: `${file}:${row} ${name === undefined ? "" : `${name} `}${rule}`,
        },
      ];
    })
    .toSorted(
      (a, b) => a.file.localeCompare(b.file) || a.row - b.row || a.text.localeCompare(b.text),
    )
    .map(({ text }) => text);
};

it("bans module mocks, spies and assertions that a function was called in tests and their test/ helpers, under any name for vi, and leaves other code alone", () => {
  expect(
    lint({
      "src/loop.test.ts": `import { expect, it, vi } from "vitest";
vi.mock("./loop.ts");
vi.doMock("./loop.ts");
it("runs", () => {
  const fake = vi.fn();
  const spy = vi.spyOn(console, "log");
  expect(fake).toHaveBeenCalled();
  expect(fake).not.toHaveBeenCalledWith(1);
  expect(fake).toHaveBeenCalledTimes(1);
  expect(spy).toHaveBeenNthCalledWith(1, "a");
  expect(spy).toHaveBeenLastCalledWith("a");
  expect(fake).toBeCalled();
  expect(fake.mock.calls).toEqual([[1]]);
});
`,
      "src/alias.test.ts": `import { vi as vitest } from "vitest";
import * as V from "vitest";
vitest.mock("./loop.ts");
V.vi.mock("./loop.ts");
V.vi.spyOn(console, "log");
export const { doMock, mock } = vitest;
export const fake = { mock: "a field that only shares the name" };
`,
      "src/view.test.tsx": `import { vi } from "vitest";
vi.mock("./view.tsx");
`,
      "src/test/fakes.ts": `import { vi } from "vitest";
export const watch = () => vi.spyOn(console, "log");
`,
      "src/config.ts": `export const mocked = (config: { readonly mock: boolean }) => config.mock;
export const watch = (target: { spyOn(): void; toHaveBeenCalled(): void }) => {
  target.spyOn();
  target.toHaveBeenCalled();
};
`,
    }),
  ).toEqual([
    "src/alias.test.ts:3 mock eslint(no-restricted-properties)",
    "src/alias.test.ts:4 mock eslint(no-restricted-properties)",
    "src/alias.test.ts:5 spyOn eslint(no-restricted-properties)",
    "src/alias.test.ts:6 doMock eslint(no-restricted-properties)",
    "src/alias.test.ts:6 mock eslint(no-restricted-properties)",
    "src/loop.test.ts:2 mock eslint(no-restricted-properties)",
    "src/loop.test.ts:3 doMock eslint(no-restricted-properties)",
    "src/loop.test.ts:6 spyOn eslint(no-restricted-properties)",
    "src/loop.test.ts:7 toHaveBeenCalled eslint(no-restricted-properties)",
    "src/loop.test.ts:8 toHaveBeenCalledWith eslint(no-restricted-properties)",
    "src/loop.test.ts:9 toHaveBeenCalledTimes eslint(no-restricted-properties)",
    "src/loop.test.ts:10 toHaveBeenNthCalledWith eslint(no-restricted-properties)",
    "src/loop.test.ts:11 toHaveBeenLastCalledWith eslint(no-restricted-properties)",
    "src/loop.test.ts:12 toBeCalled eslint(no-restricted-properties)",
    "src/loop.test.ts:13 mock eslint(no-restricted-properties)",
    "src/test/fakes.ts:2 spyOn eslint(no-restricted-properties)",
    "src/view.test.tsx:2 mock eslint(no-restricted-properties)",
  ]);
}, 30_000);

it("bans the effect barrel and area barrels, imported or required, and passes one namespace per module", () => {
  expect(
    lint({
      "src/store.ts": `import { Effect } from "effect";
import * as Sql from "effect/sql";
import * as SqlClient from "effect/sql/SqlClient";
import * as Schema from "effect/Schema";
export * from "effect/reactivity";
export const late = () => import("effect");
export const all = [Effect, Sql, SqlClient, Schema];
export const required = require("effect");
export const area = require("effect/sql");
`,
    }),
  ).toEqual([
    "src/store.ts:1 effect eslint(no-restricted-imports)",
    "src/store.ts:2 effect/sql eslint(no-restricted-imports)",
    "src/store.ts:5 effect/reactivity eslint(no-restricted-imports)",
    "src/store.ts:6 effect eslint(no-restricted-imports)",
    "src/store.ts:8 typescript(no-require-imports)",
    "src/store.ts:9 typescript(no-require-imports)",
  ]);
}, 30_000);

it("fails an import cycle at run time and passes one made only of type imports", () => {
  expect(
    lint({
      "src/loop.ts": `import { tools } from "./tools.ts";\nexport const loop = () => tools;\n`,
      "src/tools.ts": `import { loop } from "./loop.ts";\nexport const tools = () => loop;\n`,
      "src/action.ts": `import type { Actions } from "./actions.ts";\nexport type Action = { readonly all: Actions };\n`,
      "src/actions.ts": `import type { Action } from "./action.ts";\nexport type Actions = ReadonlyArray<Action>;\n`,
    }),
  ).toEqual(["src/loop.ts:1 import(no-cycle)", "src/tools.ts:1 import(no-cycle)"]);
}, 30_000);

it("bans Node built-in modules outside scripts/ and tests, by node: name or bare name, imported, re-exported or required", () => {
  expect(
    lint({
      "packages/daemon/src/daemon.ts": `import * as Os from "node:os";
import { join } from "path";
export * from "node:fs";
export const late = () => import("node:child_process");
export const home = Os.homedir();
export const sqlite = import("bun:sqlite");
export const required = require("node:util");
export const joined = join;
`,
      "plugins/models/src/home.test.ts": `import { tmpdir } from "node:os";\nexport const dir = tmpdir();\n`,
      "plugins/models/test/fake.ts": `import { createServer } from "node:http";\nexport const server = createServer;\n`,
      "scripts/build.ts": `import { spawnSync } from "node:child_process";\nexport const run = spawnSync;\n`,
    }),
  ).toEqual([
    "packages/daemon/src/daemon.ts:1 import(no-nodejs-modules)",
    "packages/daemon/src/daemon.ts:2 import(no-nodejs-modules)",
    "packages/daemon/src/daemon.ts:3 import(no-nodejs-modules)",
    "packages/daemon/src/daemon.ts:4 import(no-nodejs-modules)",
    "packages/daemon/src/daemon.ts:7 import(no-nodejs-modules)",
    "packages/daemon/src/daemon.ts:7 typescript(no-require-imports)",
  ]);
}, 30_000);

it("lets a view of the shared front end, the desktop app or the phone app import @usepico/ui-page/api and no other entry of it", () => {
  const imports = `import { ConnectionStatus } from "@usepico/ui-page/api";
import { FrontEnd } from "@usepico/ui-page/front-end";
import { loopback } from "../service/loopback.ts";
export const all = [ConnectionStatus, FrontEnd, loopback];
`;
  const views = [
    "plugins/ui/desktop/src/page/view/shell.ts",
    "plugins/ui/mobile/src/page/view/status.ts",
    "plugins/ui/page/src/view/problem.ts",
  ];
  expect(lint(Object.fromEntries(views.map((view) => [view, imports])))).toEqual(
    views.flatMap((view) => [
      `${view}:2 @usepico/ui-page/front-end eslint(no-restricted-imports)`,
      `${view}:3 ../service/loopback.ts eslint(no-restricted-imports)`,
    ]),
  );
}, 30_000);

it("lets a desktop view import only effect namespaces, effect/ui, effect/reactivity, the views beside it and the queries and commands in page/api.ts", () => {
  expect(
    lint({
      "plugins/ui/desktop/src/page/view/shell.ts": `import * as Html from "effect/ui/html/Html";
import * as Query from "effect/ui/Query";
import { Probe } from "../api.ts";
import { Daemon } from "../service/daemon.ts";
import { launchFrom } from "../../main/home.ts";
import { connectWith } from "@usepico/server/protocol";
import * as SqliteClient from "@effect/sql-sqlite-wasm/SqliteClient";
import * as HttpClient from "effect/http/HttpClient";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as RpcClient from "effect/rpc/RpcClient";
import * as Socket from "effect/socket/Socket";
import * as SqlClient from "effect/sql/SqlClient";
import { app } from "electron";
import { Effect } from "effect";
import "../worker.ts";
import { launchIn } from "../../launch.ts";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Row } from "./row.ts";
import WebSocket from "ws";
export const all = [Html, Query, Probe, Daemon, launchFrom, connectWith, SqliteClient, HttpClient];
export const more = [KeyValueStore, RpcClient, Socket, SqlClient, app, Effect, launchIn, Option];
export const rest = [AsyncResult, Row, WebSocket];
`,
      "plugins/ui/desktop/src/page/service/front-end.ts": `import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { connectWith } from "@usepico/server/protocol";
import { Probe } from "../api.ts";
import { Daemon } from "./daemon.ts";
export const all = [KeyValueStore, connectWith, Probe, Daemon];
`,
    }),
  ).toEqual([
    "plugins/ui/desktop/src/page/view/shell.ts:4 ../service/daemon.ts eslint(no-restricted-imports)",
    "plugins/ui/desktop/src/page/view/shell.ts:5 ../../main/home.ts eslint(no-restricted-imports)",
    "plugins/ui/desktop/src/page/view/shell.ts:6 @usepico/server/protocol eslint(no-restricted-imports)",
    "plugins/ui/desktop/src/page/view/shell.ts:7 @effect/sql-sqlite-wasm/SqliteClient eslint(no-restricted-imports)",
    "plugins/ui/desktop/src/page/view/shell.ts:8 effect/http/HttpClient eslint(no-restricted-imports)",
    "plugins/ui/desktop/src/page/view/shell.ts:9 effect/persistence/KeyValueStore eslint(no-restricted-imports)",
    "plugins/ui/desktop/src/page/view/shell.ts:10 effect/rpc/RpcClient eslint(no-restricted-imports)",
    "plugins/ui/desktop/src/page/view/shell.ts:11 effect/socket/Socket eslint(no-restricted-imports)",
    "plugins/ui/desktop/src/page/view/shell.ts:12 effect/sql/SqlClient eslint(no-restricted-imports)",
    "plugins/ui/desktop/src/page/view/shell.ts:13 electron eslint(no-restricted-imports)",
    "plugins/ui/desktop/src/page/view/shell.ts:14 effect eslint(no-restricted-imports)",
    "plugins/ui/desktop/src/page/view/shell.ts:15 ../worker.ts eslint(no-restricted-imports)",
    "plugins/ui/desktop/src/page/view/shell.ts:16 ../../launch.ts eslint(no-restricted-imports)",
    "plugins/ui/desktop/src/page/view/shell.ts:20 ws eslint(no-restricted-imports)",
  ]);
}, 30_000);

it("lets the desktop app's Electron main process and build scripts use Node built-ins, and not its window", () => {
  expect(
    lint({
      "plugins/ui/desktop/src/main/routes.ts": `import { readFile } from "node:fs/promises";\nexport const read = readFile;\n`,
      "plugins/ui/desktop/scripts/build.ts": `import { join } from "node:path";\nexport const joined = join;\n`,
      "plugins/ui/desktop/src/page/page.ts": `import { join } from "node:path";\nexport const joined = join;\n`,
    }),
  ).toEqual(["plugins/ui/desktop/src/page/page.ts:1 import(no-nodejs-modules)"]);
}, 30_000);

it("lets the shared front end's build scripts and what finds a home use Node built-ins, and not its page", () => {
  const joined = `import { join } from "node:path";\nexport const joined = join;\n`;
  expect(
    lint({
      "plugins/ui/page/scripts/build.ts": joined,
      "plugins/ui/page/src/home.ts": joined,
      "plugins/ui/page/src/roots.ts": joined,
    }),
  ).toEqual(["plugins/ui/page/src/roots.ts:1 import(no-nodejs-modules)"]);
}, 30_000);

it("lets the phone app's scripts use Node built-ins, and not its page", () => {
  const joined = `import { join } from "node:path";\nexport const joined = join;\n`;
  expect(
    lint({
      "plugins/ui/mobile/scripts/build.ts": joined,
      "plugins/ui/mobile/src/page/page.ts": joined,
    }),
  ).toEqual(["plugins/ui/mobile/src/page/page.ts:1 import(no-nodejs-modules)"]);
}, 30_000);

it("keeps a plugin's front-end code off the shared front end", () => {
  expect(
    lint({
      "plugins/todo/src/ui.ts": `import { ConnectionStatus } from "@usepico/ui-page/api";\nexport const all = [ConnectionStatus];\n`,
    }),
  ).toEqual(["plugins/todo/src/ui.ts:1 @usepico/ui-page/api eslint(no-restricted-imports)"]);
}, 30_000);

it("keeps a plugin's front-end code off the connection, the device database and the window's own code, and leaves the plugin's other code alone", () => {
  const imports = `import { Daemon } from "@usepico/ui/client";
import * as Html from "effect/ui/html/Html";
import { TodoApi } from "./api.ts";
import { connect } from "@usepico/server/client";
import { connectWith } from "@usepico/server/protocol";
import { FrontEnd } from "@usepico/ui-desktop/front-end";
import * as SqliteClient from "@effect/sql-sqlite-wasm/SqliteClient";
import * as SqlClient from "effect/sql/SqlClient";
import * as Socket from "effect/socket/Socket";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
export const all = [Daemon, Html, TodoApi, connect, connectWith, FrontEnd, SqliteClient];
export const more = [SqlClient, Socket, KeyValueStore];
`;
  const banned = (file: string) =>
    [
      "4 @usepico/server/client",
      "5 @usepico/server/protocol",
      "6 @usepico/ui-desktop/front-end",
      "7 @effect/sql-sqlite-wasm/SqliteClient",
      "8 effect/sql/SqlClient",
      "9 effect/socket/Socket",
      "10 effect/persistence/KeyValueStore",
    ].map((line) => `${file}:${line} eslint(no-restricted-imports)`);
  expect(
    lint({
      "plugins/todo/src/ui.ts": imports,
      "plugins/todo/src/ui/list.ts": imports,
      "plugins/ui/test/fixtures/todo/src/ui.ts": imports,
      "plugins/todo/src/index.ts": imports,
    }),
  ).toEqual([
    ...banned("plugins/todo/src/ui.ts"),
    ...banned("plugins/todo/src/ui/list.ts"),
    ...banned("plugins/ui/test/fixtures/todo/src/ui.ts"),
  ]);
}, 30_000);
