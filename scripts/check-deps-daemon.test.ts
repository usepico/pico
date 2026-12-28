import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { checkDeps } from "./check-deps.ts";

it("passes a plugin importing the daemon's /api entry, which pico/daemon's actions are called through", () => {
  const root = mkdtempSync(join(tmpdir(), "check-deps-"));
  try {
    const files = {
      "packages/daemon/package.json": JSON.stringify({
        name: "@usepico/daemon",
        exports: { "./api": "./src/api.ts" },
      }),
      "plugins/page/src/ui.ts": 'import "@usepico/daemon/api";\n',
    };
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    }
    expect(checkDeps(root, Object.keys(files))).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("fails a plugin importing the daemon by its name, which only its /api entry is open to", () => {
  const root = mkdtempSync(join(tmpdir(), "check-deps-"));
  try {
    const files = {
      "packages/daemon/package.json": JSON.stringify({
        name: "@usepico/daemon",
        exports: { ".": "./src/index.ts", "./api": "./src/api.ts" },
      }),
      "plugins/page/src/ui.ts": 'import "@usepico/daemon";\n',
    };
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    }
    expect(checkDeps(root, Object.keys(files)).map((v) => v.message)).toEqual([
      "plugins/page/src/ui.ts:1 imports @usepico/daemon: a plugin reaches the daemon only through its /api entry, @usepico/daemon/api (the layer table in scripts/check-deps.ts)",
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
