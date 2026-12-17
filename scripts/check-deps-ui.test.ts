import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkDeps } from "./check-deps.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const repo = (files: Record<string, string | object>) => {
  const root = mkdtempSync(join(tmpdir(), "check-deps-ui-"));
  roots.push(root);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(
      join(root, path),
      typeof content === "string" ? content : JSON.stringify(content),
    );
  }
  return root;
};

// The violations in a repo of the given files, a layer violation as "<file>:<line> <specifier>".
const layerViolations = (files: Record<string, string | object>) =>
  checkDeps(repo(files), Object.keys(files)).map((violation) =>
    violation.kind === "layer"
      ? `${violation.file}:${violation.line} ${violation.specifier}`
      : violation.message,
  );

const messages = (files: Record<string, string | object>) =>
  checkDeps(repo(files), Object.keys(files)).map((violation) => violation.message);

const server = {
  "plugins/server/package.json": {
    name: "@usepico/server",
    exports: {
      ".": "./src/index.ts",
      "./api": "./src/api.ts",
      "./client": "./src/client.ts",
      "./protocol": "./src/portable.ts",
    },
  },
  "plugins/loop/package.json": {
    name: "@usepico/loop",
    exports: { ".": "./src/index.ts", "./api": "./src/api.ts", "./protocol": "./src/protocol.ts" },
  },
  "packages/kernel-api/package.json": {
    name: "@usepico/kernel-api",
    exports: { ".": "./src/index.ts" },
  },
};

describe("the renderer and desktop layers", () => {
  it("passes the renderer importing ui-api, and fails it importing the kernel, kernel-api or a plugin", () => {
    const file = "packages/renderer/src/nodes.tsx";
    const files = {
      ...server,
      [file]:
        'import "react-native";\nimport "@usepico/ui-api";\nimport "@usepico/kernel";\nimport "@usepico/kernel-api";\nimport "@usepico/server/protocol";\n',
    };
    expect(layerViolations(files)).toEqual([
      `${file}:3 @usepico/kernel`,
      `${file}:4 @usepico/kernel-api`,
      `${file}:5 @usepico/server/protocol`,
    ]);
    expect(messages(files)[0]).toBe(
      `${file}:3 imports @usepico/kernel: it is layer kernel, and layer renderer imports only ui-api (the layer table in scripts/check-deps.ts)`,
    );
  });

  it("passes the desktop importing ui-api, the renderer and @usepico/server/protocol, and its fixture plugins importing kernel-api and /api entries, and fails desktop code importing any other plugin entry, another plugin's /protocol entry among them, or the kernel", () => {
    const file = "packages/desktop/src/page/connect.ts";
    const files = {
      ...server,
      [file]:
        'import "@usepico/ui-api";\nimport "@usepico/renderer";\nimport "@usepico/server/protocol";\nimport "@usepico/loop";\nimport "@usepico/server/client";\nimport "@usepico/server/api";\nimport "@usepico/kernel-api";\nimport "@usepico/kernel";\nimport "@usepico/loop/protocol";\n',
      "packages/desktop/test/fixtures/plugin-card/src/index.ts":
        'import "@usepico/kernel-api";\nimport "@usepico/server/api";\n',
    };
    expect(layerViolations(files)).toEqual([
      `${file}:4 @usepico/loop`,
      `${file}:5 @usepico/server/client`,
      `${file}:6 @usepico/server/api`,
      `${file}:7 @usepico/kernel-api`,
      `${file}:8 @usepico/kernel`,
      `${file}:9 @usepico/loop/protocol`,
    ]);
    expect(messages(files)[0]).toBe(
      `${file}:4 imports @usepico/loop: layer desktop imports only @usepico/server/protocol of the plugins (the layer table in scripts/check-deps.ts)`,
    );
    expect(messages(files)[4]).toBe(
      `${file}:8 imports @usepico/kernel: it is layer kernel, and layer desktop imports only ui-api, renderer, @usepico/server/protocol (the layer table in scripts/check-deps.ts)`,
    );
  });

  it.each([
    ["kernel", "packages/kernel/src/boot.ts"],
    ["host", "packages/host/src/layer.ts"],
    ["runtime", "packages/runtime/src/main.ts"],
    ["a plugin", "plugins/title/src/index.ts"],
    ["ui-api", "packages/ui-api/src/nodes.ts"],
  ])("fails %s importing the renderer or the desktop, naming their layers", (_, file) => {
    expect(
      messages({ [file]: 'import "@usepico/renderer";\nimport "@usepico/desktop";\n' }),
    ).toEqual([
      expect.stringMatching(
        new RegExp(`^${file}:1 imports @usepico/renderer: it is layer renderer, and layer `),
      ),
      expect.stringMatching(
        new RegExp(`^${file}:2 imports @usepico/desktop: it is layer desktop, and layer `),
      ),
    ]);
  });
});

describe("the mobile layer", () => {
  it("passes the mobile app importing ui-api, the renderer and @usepico/server/protocol, and its fixture plugins importing kernel-api and /api entries, and fails app code importing the kernel, kernel-api or any other plugin entry", () => {
    const file = "packages/mobile/src/connect.ts";
    const files = {
      ...server,
      [file]:
        'import "@usepico/ui-api";\nimport "@usepico/renderer";\nimport "@usepico/server/protocol";\nimport "@usepico/kernel";\nimport "@usepico/server/client";\nimport "@usepico/kernel-api";\nimport "@usepico/server/api";\nimport "@usepico/loop/protocol";\n',
      "packages/mobile/test/fixtures/plugin-drawn/src/index.ts":
        'import "@usepico/kernel-api";\nimport "@usepico/server/api";\n',
    };
    expect(layerViolations(files)).toEqual([
      `${file}:4 @usepico/kernel`,
      `${file}:5 @usepico/server/client`,
      `${file}:6 @usepico/kernel-api`,
      `${file}:7 @usepico/server/api`,
      `${file}:8 @usepico/loop/protocol`,
    ]);
    expect(messages(files)[1]).toBe(
      `${file}:5 imports @usepico/server/client: layer mobile imports only @usepico/server/protocol of the plugins (the layer table in scripts/check-deps.ts)`,
    );
  });

  it.each([
    ["kernel", "packages/kernel/src/boot.ts"],
    ["the renderer", "packages/renderer/src/nodes.tsx"],
    ["the desktop", "packages/desktop/src/page/app.tsx"],
    ["a plugin", "plugins/title/src/index.ts"],
  ])("fails %s importing the mobile app, naming its layer", (_, file) => {
    expect(messages({ [file]: 'import "@usepico/mobile";\n' })).toEqual([
      expect.stringMatching(
        new RegExp(`^${file}:1 imports @usepico/mobile: it is layer mobile, and layer `),
      ),
    ]);
  });
});
