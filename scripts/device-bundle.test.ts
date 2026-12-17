import { readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildPlugin } from "./build-plugin.ts";
import {
  devfix,
  evaluated,
  fixtures,
  out,
  roots,
  search,
  tempPackage,
} from "./test/plugin-package.ts";

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("buildPlugin", () => {
  it("bundles the entry its package.json exports at ./device into dist/device.js, one CommonJS file with its own effect that runs where no require exists, and names it in pico.device", async () => {
    const built = await buildPlugin(devfix(search), out());
    expect(readdirSync(built.dir, { encoding: "utf8", recursive: true }).toSorted()).toEqual([
      "dist",
      "dist/device.js",
      "dist/index.js",
      "package.json",
    ]);
    expect(JSON.parse(readFileSync(join(built.dir, "package.json"), "utf8"))).toStrictEqual({
      name: "@acme/devfix",
      type: "module",
      pico: {
        entry: "dist/index.js",
        device: "dist/device.js",
        kernelApi: "0.1.0",
        effect: "4.2.0",
      },
    });
    const code = readFileSync(join(built.dir, "dist", "device.js"), "utf8");
    expect(/^\s*(?:import|export)\b/mu.test(code)).toBe(false);
    expect(code.includes("require(")).toBe(false);
    expect(code.includes('"~effect/Schema/Schema"')).toBe(true);
    const { exports } = evaluated(code);
    expect(typeof exports.Search).toBe("function");
    const Search = exports.Search as (props: unknown) => unknown;
    expect(JSON.parse(JSON.stringify(Search({ query: "pico" })))).toEqual({
      t: "Text",
      c: ["results for pico"],
    });
    expect(() => Search({ query: 7 })).toThrow();
  }, 60_000);

  it("bundles into the device code the one effect copy the plugin's directory resolves, also for @usepico/ui-api's imports of effect", async () => {
    const pkg = tempPackage(
      {
        "package.json": JSON.stringify({
          name: "@acme/devfix",
          exports: { ".": "./src/index.ts", "./device": "./src/device.ts" },
        }),
        "src/index.ts": 'export default "devfix";\n',
        "src/device.ts": search,
      },
      join(fixtures, "plugin-todo", "node_modules", "effect"),
    );
    const built = await buildPlugin(pkg, out());
    const code = readFileSync(join(built.dir, "dist", "device.js"), "utf8");
    expect(code.split('"~effect/Schema/Schema"').length - 1).toBe(1);
  }, 60_000);

  it.each(["node:fs", "fs", "path", "bun:sqlite", "bun", "bun:no-such-module"])(
    "refuses a device entry whose graph imports %s, naming the plugin, the import and its importer, and writes nothing",
    async (specifier) => {
      const dir = out();
      const pkg = devfix('import { search } from "./search.ts";\nexport const Search = search;\n', {
        "src/search.ts": `import * as builtin from ${JSON.stringify(specifier)};\nexport const search = () => Object.keys(builtin);\n`,
      });
      await expect(buildPlugin(pkg, dir)).rejects.toThrow(
        `${pkg}: bundling its device code failed:\n  ${join(realpathSync(pkg), "src", "search.ts")} imports "${specifier}"; device code cannot import Node or Bun builtins`,
      );
      expect(readdirSync(dir)).toEqual([]);
    },
    60_000,
  );

  it("refuses a device bundle that still calls require, as a dependency that requires a computed name leaves it, and writes nothing", async () => {
    const dir = out();
    const pkg = devfix('import load from "dynamic";\nexport const Search = () => load("x");\n', {
      "node_modules/dynamic/package.json": JSON.stringify({ name: "dynamic", main: "index.js" }),
      "node_modules/dynamic/index.js": "module.exports = (name) => require(name);\n",
    });
    await expect(buildPlugin(pkg, dir)).rejects.toThrow(
      `${pkg}: its device bundle calls require(), which no device defines; a module it bundles may require a name computed at run time`,
    );
    expect(readdirSync(dir)).toEqual([]);
  }, 60_000);

  it("refuses a device bundle that still calls import, as an import of a computed name leaves it, and writes nothing", async () => {
    const dir = out();
    const pkg = devfix("export const Search = (name: string) => import(name);\n");
    await expect(buildPlugin(pkg, dir)).rejects.toThrow(
      `${pkg}: its device bundle calls import(), which no device defines; a module it bundles may import a name computed at run time`,
    );
    expect(readdirSync(dir)).toEqual([]);
  }, 60_000);

  it.each([
    [
      "a method named import or require",
      'export const Search = (x: Record<"import" | "require", (name: string) => string>) => x.import("ok") + x.require("!");\n',
      { import: (name: string) => name, require: (name: string) => name },
      "ok!",
    ],
    [
      "a string",
      'export const Search = () => "please import(foo) and require(bar)";\n',
      undefined,
      "please import(foo) and require(bar)",
    ],
    [
      "a comment",
      '/*! require(x) and import(y) */\nexport const Search = () => "commented";\n',
      undefined,
      "commented",
    ],
  ])(
    "bundles device code whose require( or import( text is %s, which calls no loader",
    async (_, device, props, result) => {
      const built = await buildPlugin(devfix(device), out());
      const code = readFileSync(join(built.dir, "dist", "device.js"), "utf8");
      expect(code).toMatch(/(?:require|import)\(/u);
      const Search = evaluated(code).exports.Search as (props: unknown) => unknown;
      expect(Search(props)).toBe(result);
    },
    60_000,
  );

  it("refuses a device bundle that uses import.meta, which a function body cannot parse, and writes nothing", async () => {
    const dir = out();
    const pkg = devfix("export const Search = () => import.meta.env;\n");
    await expect(buildPlugin(pkg, dir)).rejects.toThrow(
      `${pkg}: its device bundle does not parse as the body of a function, which a device evaluates it as: `,
    );
    expect(readdirSync(dir)).toEqual([]);
  }, 60_000);

  it("refuses a device export that is not a path", async () => {
    const pkg = tempPackage({
      "package.json": JSON.stringify({
        name: "@acme/devfix",
        exports: { ".": "./src/index.ts", "./device": { import: "./src/device.ts" } },
      }),
      "src/index.ts": 'export default "devfix";\n',
    });
    await expect(buildPlugin(pkg, out())).rejects.toThrow(
      `${pkg}/package.json exports a "./device" entry that is not a path`,
    );
  });
});
