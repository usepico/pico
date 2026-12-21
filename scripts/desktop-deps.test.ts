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
