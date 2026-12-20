import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildPlugin } from "./build-plugin.ts";
import { out, roots, tempPackage } from "./test/plugin-package.ts";

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const ui = [
  'import * as Effect from "effect/Effect";',
  'import { Html } from "effect/ui/html";',
  'import { title } from "./title.ts";',
  "export { title };",
  "export const html = Html;",
  "export const ready = Effect.runSync(Effect.succeed(`${title} ready`));",
  "",
].join("\n");

// A plugin package whose ./ui export is src/ui.ts, beside the given files.
const withUi = (more: Record<string, string> = {}) =>
  tempPackage({
    "package.json": JSON.stringify({
      name: "@acme/plugin-ui",
      exports: { ".": "./src/index.ts", "./ui": "./src/ui.ts" },
    }),
    "src/index.ts": 'export default "daemon side";\n',
    "src/ui.ts": ui,
    "src/title.ts": 'export const title = "Todo";\n',
    ...more,
  });

const effectCopies = (code: string) => [
  ...new Set(
    [...code.matchAll(/\/(effect@[^/]+)\/node_modules\/effect\//gu)].map(([, copy]) => copy),
  ),
];

describe("buildPlugin with a ./ui export", () => {
  it("bundles the ./ui export into dist/ui.js beside dist/index.js, one browser module that imports nothing and holds the effect copy its own directory resolves", async () => {
    const built = await buildPlugin(withUi(), out());
    expect(readdirSync(built.dir, { encoding: "utf8", recursive: true }).toSorted()).toEqual([
      "dist",
      "dist/index.js",
      "dist/ui.js",
      "package.json",
    ]);
    expect(JSON.parse(readFileSync(join(built.dir, "package.json"), "utf8"))).toStrictEqual({
      name: "@acme/plugin-ui",
      type: "module",
      pico: { entry: "dist/index.js" },
    });
    const code = readFileSync(join(built.dir, "dist", "ui.js"), "utf8");
    expect(new Bun.Transpiler({ loader: "js" }).scanImports(code)).toEqual([]);
    expect(effectCopies(code)).toEqual(["effect@4.2.0"]);
    const module = await import(join(built.dir, "dist", "ui.js"));
    expect(module.ready).toBe("Todo ready");
  }, 60_000);

  it("bundles for a browser, taking the browser condition of each package the ./ui export imports, while dist/index.js takes the bun one", async () => {
    const built = await buildPlugin(
      withUi({
        "src/title.ts": 'export { title } from "dep";\n',
        "src/index.ts": 'export { title as default } from "dep";\n',
        "node_modules/dep/package.json": JSON.stringify({
          name: "dep",
          exports: { ".": { browser: "./browser.js", bun: "./bun.js" } },
        }),
        "node_modules/dep/browser.js": 'export const title = "from browser.js";\n',
        "node_modules/dep/bun.js": 'export const title = "from bun.js";\n',
      }),
      out(),
    );
    const ui = readFileSync(join(built.dir, "dist", "ui.js"), "utf8");
    const index = readFileSync(join(built.dir, "dist", "index.js"), "utf8");
    expect([ui.includes('"from browser.js"'), ui.includes('"from bun.js"')]).toEqual([true, false]);
    expect([index.includes('"from browser.js"'), index.includes('"from bun.js"')]).toEqual([
      false,
      true,
    ]);
  }, 60_000);

  it("builds a new version when a module only the ./ui export imports changes", async () => {
    const dir = out();
    const pkg = withUi();
    const first = await buildPlugin(pkg, dir);
    writeFileSync(join(pkg, "src", "title.ts"), 'export const title = "Notes";\n');
    const changed = await buildPlugin(pkg, dir);
    expect(changed.version).not.toBe(first.version);
    expect(readFileSync(join(changed.dir, "dist", "ui.js"), "utf8")).toContain('"Notes"');
  }, 60_000);

  it.each([
    ["node:fs", "src/title.ts"],
    ["fs", "src/title.ts"],
    ["bun:sqlite", "src/title.ts"],
    ["node:os", "node_modules/dep/index.js"],
  ])(
    "refuses a ./ui export that imports %s, which %s imports, naming the package and the module, and writes no version",
    async (module, importer) => {
      const dir = out();
      const line = `import * as m from "${module}";\nexport const title = String(m);\n`;
      const pkg = withUi(
        importer === "src/title.ts"
          ? { "src/title.ts": line }
          : {
              "src/title.ts": 'export { title } from "dep";\n',
              "node_modules/dep/package.json": JSON.stringify({ name: "dep", main: "index.js" }),
              "node_modules/dep/index.js": line,
            },
      );
      await expect(buildPlugin(pkg, dir)).rejects.toThrow(
        `bundling src/ui.ts of @acme/plugin-ui failed:\n  ${importer} imports ${module}, which is built into Bun and Node; a browser has no such module`,
      );
      expect(readdirSync(dir)).toEqual([]);
    },
    60_000,
  );

  it("refuses a ./ui export that is not a path, and writes no version", async () => {
    const dir = out();
    const pkg = withUi({
      "package.json": JSON.stringify({
        name: "@acme/plugin-ui",
        exports: { ".": "./src/index.ts", "./ui": { browser: "./src/ui.ts" } },
      }),
    });
    await expect(buildPlugin(pkg, dir)).rejects.toThrow(
      `${pkg}/package.json exports a "./ui" entry that is not a path`,
    );
    expect(readdirSync(dir)).toEqual([]);
  }, 60_000);
});
