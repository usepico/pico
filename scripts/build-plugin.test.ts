import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it } from "vitest";
import { buildPlugin } from "./build-plugin.ts";

const repo = join(import.meta.dirname, "..");
const fixtures = join(repo, "packages", "host", "test", "fixtures");

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const out = () => {
  const root = mkdtempSync(join(tmpdir(), "build-plugin-"));
  roots.push(root);
  return root;
};

// A plugin package in a temporary directory whose @usepico packages are this repo's, as is its effect
// unless the caller names another copy.
const tempPackage = (
  files: Record<string, string>,
  effect = join(repo, "node_modules", "effect"),
) => {
  const dir = out();
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  mkdirSync(join(dir, "node_modules", "@usepico"), { recursive: true });
  symlinkSync(effect, join(dir, "node_modules", "effect"));
  for (const name of ["kernel-api", "ui-api"])
    symlinkSync(join(repo, "packages", name), join(dir, "node_modules", "@usepico", name));
  return dir;
};

const devfix = (device: string, more: Record<string, string> = {}) =>
  tempPackage({
    "package.json": JSON.stringify({
      name: "@acme/devfix",
      exports: { ".": "./src/index.ts", "./device": "./src/device.ts" },
    }),
    "src/index.ts": 'export default "devfix";\n',
    "src/device.ts": device,
    ...more,
  });

const search = [
  'import * as Schema from "effect/Schema";',
  'import { DeviceTree } from "@usepico/ui-api";',
  "const Props = Schema.Struct({ query: Schema.String });",
  "export const Search = (props: unknown) => {",
  "  const { query } = Schema.decodeUnknownSync(Props)(props);",
  '  return Schema.decodeUnknownSync(DeviceTree)({ t: "Text", c: [`results for ${query}`] });',
  "};",
  "",
].join("\n");

// Evaluates a device bundle the way a client shell does, in a fresh realm that has no require,
// process or Bun. Effect constructs a TextEncoder and a TextDecoder as it loads, which browsers
// define and a fresh realm lacks.
const evaluated = (code: string) =>
  runInNewContext(
    'const module = { exports: {} }; new Function("module", "exports", code)(module, module.exports); module;',
    { code, TextEncoder, TextDecoder },
  ) as { readonly exports: Record<string, unknown> };

const withFiles = (listed: string) =>
  tempPackage({
    "package.json": JSON.stringify({
      name: "@acme/plugin-files",
      exports: { ".": "./src/index.ts" },
      pico: { files: "./files.ts" },
    }),
    "src/index.ts": 'export default "files";\n',
    "files.ts": `export const files = () => (${listed});\n`,
    "data/a.txt": "a\n",
    "data/b.txt": "b\n",
  });

// The effect copies a bundle holds, by the module paths bun build writes above each module.
const effectCopies = (code: string) => [
  ...new Set(
    [...code.matchAll(/\/(effect@[^/]+)\/node_modules\/effect\//gu)].map(([, copy]) => copy),
  ),
];

describe("buildPlugin", () => {
  it.each([
    ["plugin-todo", "@acme/plugin-todo", "4.1.7"],
    ["plugin-audit", "@acme/plugin-audit", "4.2.0"],
  ])(
    "bundles %s into <out>/<version>/ with the one effect copy its own directory resolves, also for kernel-api's imports of effect, and records the versions it bundled in package.json",
    async (fixture, name, effect) => {
      const dir = out();
      const built = await buildPlugin(join(fixtures, fixture), dir);
      expect(built).toEqual({
        version: expect.stringMatching(/^[0-9a-f]{12}$/u),
        dir: join(dir, built.version),
      });
      expect(readdirSync(dir)).toEqual([built.version]);
      expect(readdirSync(built.dir, { encoding: "utf8", recursive: true }).toSorted()).toEqual([
        "dist",
        "dist/index.js",
        "package.json",
      ]);
      expect(JSON.parse(readFileSync(join(built.dir, "package.json"), "utf8"))).toStrictEqual({
        name,
        type: "module",
        pico: { entry: "dist/index.js", kernelApi: "0.1.0", effect },
      });
      expect(effectCopies(readFileSync(join(built.dir, "dist", "index.js"), "utf8"))).toEqual([
        `effect@${effect}`,
      ]);
    },
    60_000,
  );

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

  it("builds a new version when only the device entry changes, and the version it built before when the change is undone", async () => {
    const dir = out();
    const pkg = devfix(search);
    const first = await buildPlugin(pkg, dir);
    writeFileSync(join(first.dir, "kept"), "");
    writeFileSync(join(pkg, "src", "device.ts"), search.replace("results for", "found"));
    const changed = await buildPlugin(pkg, dir);
    expect(changed.version).not.toBe(first.version);
    expect(readFileSync(join(changed.dir, "dist", "device.js"), "utf8")).toContain("found");
    writeFileSync(join(pkg, "src", "device.ts"), search);
    expect(await buildPlugin(pkg, dir)).toEqual(first);
    expect(readdirSync(first.dir)).toContain("kept");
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
      "a browser export condition",
      { exports: { ".": { browser: "./browser.js", default: "./default.js" } } },
    ],
    ["a browser field", { main: "./default.js", browser: { "./default.js": "./browser.js" } }],
  ])(
    "builds a new version when a module the device entry imports through %s changes, also while it builds",
    async (_, fields) => {
      const dir = out();
      const pkg = devfix('export { text as Search } from "dep";\n', {
        "node_modules/dep/package.json": JSON.stringify({ name: "dep", ...fields }),
        "node_modules/dep/browser.js": 'export const text = "one";\n',
        "node_modules/dep/default.js": 'export const text = "default";\n',
      });
      const first = await buildPlugin(pkg, dir);
      expect(readFileSync(join(first.dir, "dist", "device.js"), "utf8")).toContain('"one"');
      writeFileSync(join(pkg, "node_modules", "dep", "browser.js"), 'export const text = "two";\n');
      const changed = await buildPlugin(pkg, dir);
      expect(changed.version).not.toBe(first.version);
      expect(readFileSync(join(changed.dir, "dist", "device.js"), "utf8")).toContain('"two"');
      const manifest = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8"));
      writeFileSync(
        join(pkg, "package.json"),
        JSON.stringify({ ...manifest, pico: { files: "./files.ts" } }),
      );
      writeFileSync(
        join(pkg, "files.ts"),
        [
          'import { writeFileSync } from "node:fs";',
          "let calls = 0;",
          "export const files = () => {",
          "  calls += 1;",
          '  if (calls === 1) writeFileSync(new URL("node_modules/dep/browser.js", import.meta.url), \'export const text = "three";\\n\');',
          "  return {};",
          "};",
          "",
        ].join("\n"),
      );
      const edited = await buildPlugin(pkg, out());
      expect(readFileSync(join(edited.dir, "dist", "device.js"), "utf8")).toContain('"three"');
    },
    60_000,
  );

  it("builds once when nothing changes while it builds, so the files() of pico.files runs once", async () => {
    const calls = join(out(), "calls");
    const pkg = devfix(search, {
      "src/index.ts": 'import { text } from "./text.ts";\nexport default text;\n',
      "src/text.ts": 'export const text = "deep";\n',
      "files.ts": [
        'import { appendFileSync } from "node:fs";',
        "export const files = () => {",
        `  appendFileSync(${JSON.stringify(calls)}, "call\\n");`,
        "  return {};",
        "};",
        "",
      ].join("\n"),
    });
    const manifest = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8"));
    writeFileSync(
      join(pkg, "package.json"),
      JSON.stringify({ ...manifest, pico: { files: "./files.ts" } }),
    );
    await buildPlugin(pkg, out());
    expect(readFileSync(calls, "utf8")).toBe("call\n");
  }, 60_000);

  it("builds again from the entries package.json names when package.json changes while it builds", async () => {
    const pkg = devfix('export const Search = () => "old device";\n', {
      "src/next.ts": 'export default "new main";\n',
      "src/next-device.ts": 'export const Search = () => "new device";\n',
      "files.ts": [
        'import { readFileSync, writeFileSync } from "node:fs";',
        'const manifest = new URL("package.json", import.meta.url);',
        "let calls = 0;",
        "export const files = () => {",
        "  calls += 1;",
        "  if (calls === 1)",
        "    writeFileSync(manifest, JSON.stringify({",
        '      ...JSON.parse(readFileSync(manifest, "utf8")),',
        '      exports: { ".": "./src/next.ts", "./device": "./src/next-device.ts" },',
        "    }));",
        "  return {};",
        "};",
        "",
      ].join("\n"),
    });
    const manifest = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8"));
    writeFileSync(
      join(pkg, "package.json"),
      JSON.stringify({ ...manifest, pico: { files: "./files.ts" } }),
    );
    const built = await buildPlugin(pkg, out());
    expect(readFileSync(join(built.dir, "dist", "index.js"), "utf8")).toContain('"new main"');
    expect(readFileSync(join(built.dir, "dist", "device.js"), "utf8")).toContain('"new device"');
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

  it("names the version by the content it builds, so building the same package again gives the same directory and another package another", async () => {
    const dir = out();
    const first = await buildPlugin(join(fixtures, "plugin-boom"), dir);
    const again = await buildPlugin(join(fixtures, "plugin-boom"), dir);
    const other = await buildPlugin(join(fixtures, "plugin-hang"), dir);
    expect(again).toEqual(first);
    expect(other.version).not.toBe(first.version);
    expect(readdirSync(dir).toSorted()).toEqual([first.version, other.version].toSorted());
  }, 60_000);

  it("copies each file the module in its package.json's pico.files lists to its path in the version directory, and names the version by those files' content too", async () => {
    const dir = out();
    const pkg = withFiles(
      `{ "native/x.node": Bun.fileURLToPath(new URL("data/a.txt", import.meta.url)) }`,
    );
    const first = await buildPlugin(pkg, dir);
    expect(readdirSync(first.dir, { encoding: "utf8", recursive: true }).toSorted()).toEqual([
      "dist",
      "dist/index.js",
      "native",
      "native/x.node",
      "package.json",
    ]);
    expect(readFileSync(join(first.dir, "native", "x.node"), "utf8")).toBe("a\n");
    writeFileSync(join(pkg, "data", "a.txt"), "changed\n");
    const changed = await buildPlugin(pkg, dir);
    expect(changed.version).not.toBe(first.version);
    expect(readFileSync(join(changed.dir, "native", "x.node"), "utf8")).toBe("changed\n");
    expect(readFileSync(join(first.dir, "native", "x.node"), "utf8")).toBe("a\n");
  }, 60_000);

  it("names the version by the mode of each file it adds as well, so a file made executable gives a new version whose copy is executable", async () => {
    const dir = out();
    const pkg = withFiles(
      `{ "bin/helper": Bun.fileURLToPath(new URL("data/a.txt", import.meta.url)) }`,
    );
    const first = await buildPlugin(pkg, dir);
    expect(statSync(join(first.dir, "bin", "helper")).mode & 0o777).toBe(0o644);
    chmodSync(join(pkg, "data", "a.txt"), 0o755);
    const executable = await buildPlugin(pkg, dir);
    expect(executable.version).not.toBe(first.version);
    expect(statSync(join(executable.dir, "bin", "helper")).mode & 0o777).toBe(0o755);
  }, 60_000);

  it("builds again when a source changes while it builds, so the bundle under a version is the one its sources give", async () => {
    const pkg = tempPackage({
      "package.json": JSON.stringify({
        name: "@acme/plugin-edited",
        exports: { ".": "./src/index.ts" },
        pico: { files: "./files.ts" },
      }),
      "src/index.ts": 'export default "before";\n',
      "files.ts": [
        'import { writeFileSync } from "node:fs";',
        "let calls = 0;",
        "export const files = () => {",
        "  calls += 1;",
        '  if (calls === 1) writeFileSync(new URL("src/index.ts", import.meta.url), \'export default "after";\\n\');',
        "  return {};",
        "};",
        "",
      ].join("\n"),
    });
    const built = await buildPlugin(pkg, out());
    const code = readFileSync(join(built.dir, "dist", "index.js"), "utf8");
    expect(code).toContain('"after"');
    expect(code).not.toContain('"before"');
    expect((await buildPlugin(pkg, out())).version).toBe(built.version);
  }, 60_000);

  it("builds a new version when a module the entry imports changes, and the same one when nothing changed", async () => {
    const dir = out();
    const pkg = tempPackage({
      "package.json": JSON.stringify({
        name: "@acme/plugin-deep",
        exports: { ".": "./src/index.ts" },
      }),
      "src/index.ts": 'import { text } from "./text.ts";\nexport default text;\n',
      "src/text.ts": 'export const text = "one";\n',
    });
    const first = await buildPlugin(pkg, dir);
    expect(await buildPlugin(pkg, dir)).toEqual(first);
    writeFileSync(join(pkg, "src", "text.ts"), 'export const text = "two";\n');
    const changed = await buildPlugin(pkg, dir);
    expect(changed.version).not.toBe(first.version);
    expect(readFileSync(join(changed.dir, "dist", "index.js"), "utf8")).toContain('"two"');
  }, 60_000);

  it("builds a new version when the tsconfig.json bun compiles the sources with changes, or a config it extends does", async () => {
    const dir = out();
    const pkg = tempPackage({
      "package.json": JSON.stringify({
        name: "@acme/plugin-config",
        exports: { ".": "./src/index.ts" },
      }),
      "src/index.ts":
        "class Base { set field(value: string) { (globalThis as { seen?: string }).seen = value; } }\nexport default class Test extends Base { field = 'new'; }\n",
      "tsconfig.json":
        '{ "extends": "./base", "compilerOptions": { "useDefineForClassFields": true } }\n',
      "base.json": '{ "compilerOptions": { "strict": true } }\n',
    });
    const first = await buildPlugin(pkg, dir);
    writeFileSync(
      join(pkg, "tsconfig.json"),
      '{ "extends": "./base", "compilerOptions": { "useDefineForClassFields": false } }\n',
    );
    const changed = await buildPlugin(pkg, dir);
    expect(changed.version).not.toBe(first.version);
    writeFileSync(join(pkg, "base.json"), '{ "compilerOptions": { "strict": false } }\n');
    const base = await buildPlugin(pkg, dir);
    expect(new Set([first.version, changed.version, base.version]).size).toBe(3);
  }, 60_000);

  it("builds a new version when the package.json of a package it bundles changes, such as its sideEffects", async () => {
    const dir = out();
    const dependency = (sideEffects: boolean) =>
      JSON.stringify({ name: "dep", sideEffects, main: "index.js" });
    const pkg = tempPackage({
      "package.json": JSON.stringify({
        name: "@acme/plugin-effects",
        exports: { ".": "./src/index.ts" },
      }),
      "src/index.ts": 'import "dep";\nexport default "effects";\n',
      "node_modules/dep/package.json": dependency(true),
      "node_modules/dep/index.js": 'console.log("SIDE_EFFECT");\n',
    });
    const first = await buildPlugin(pkg, dir);
    expect(readFileSync(join(first.dir, "dist", "index.js"), "utf8")).toContain("SIDE_EFFECT");
    writeFileSync(join(pkg, "node_modules", "dep", "package.json"), dependency(false));
    const changed = await buildPlugin(pkg, dir);
    expect(changed.version).not.toBe(first.version);
  }, 60_000);

  it("follows an extends that names a package to the config its package.json's tsconfig field names, though its main is JavaScript, and names the version by that config", async () => {
    const dir = out();
    const pkg = tempPackage({
      "package.json": JSON.stringify({
        name: "@acme/plugin-shared-config",
        exports: { ".": "./src/index.ts" },
      }),
      "src/index.ts": 'export default "shared";\n',
      "tsconfig.json": '{ "extends": "@acme/config" }\n',
      "node_modules/@acme/config/package.json": JSON.stringify({
        name: "@acme/config",
        main: "index.js",
        tsconfig: "base.json",
      }),
      "node_modules/@acme/config/index.js": "module.exports = {};\n",
      "node_modules/@acme/config/base.json": '{ "compilerOptions": { "strict": true } }\n',
    });
    const first = await buildPlugin(pkg, dir);
    writeFileSync(
      join(pkg, "node_modules", "@acme", "config", "base.json"),
      '{ "compilerOptions": { "strict": false } }\n',
    );
    expect((await buildPlugin(pkg, dir)).version).not.toBe(first.version);
  }, 60_000);

  it("builds when an extends names nothing it finds, and names the version by that name", async () => {
    const dir = out();
    const pkg = tempPackage({
      "package.json": JSON.stringify({
        name: "@acme/plugin-missing-config",
        exports: { ".": "./src/index.ts" },
      }),
      "src/index.ts": 'export default "missing";\n',
      "tsconfig.json": '{ "extends": "@acme/absent-config" }\n',
    });
    const first = await buildPlugin(pkg, dir);
    expect(readFileSync(join(first.dir, "dist", "index.js"), "utf8")).toContain('"missing"');
    writeFileSync(join(pkg, "tsconfig.json"), '{ "extends": "@acme/other-absent-config" }\n');
    expect((await buildPlugin(pkg, dir)).version).not.toBe(first.version);
  }, 60_000);

  it.each([
    ["package.json", "package.json"],
    ["dist/index.js", "a file under dist/"],
    ["../x.txt", "a path outside the version directory"],
    ["/tmp/x.txt", "an absolute path"],
  ])(
    "refuses a file listed at %s, %s, and writes no version",
    async (path) => {
      const dir = out();
      const pkg = withFiles(
        `{ ${JSON.stringify(path)}: Bun.fileURLToPath(new URL("data/a.txt", import.meta.url)) }`,
      );
      await expect(buildPlugin(pkg, dir)).rejects.toThrow(
        `files() of ${join(pkg, "files.ts")} names ${path}, which the build owns or is outside the version directory`,
      );
      expect(readdirSync(dir)).toEqual([]);
    },
    60_000,
  );

  it("builds pico/models with this platform's pi-natives addon at native/, beside dist/ where its bundle loads pi-natives from, under one version however often it builds", async () => {
    const dir = out();
    const built = await buildPlugin(join(repo, "plugins", "models"), dir);
    for (const _ of [1, 2])
      expect(await buildPlugin(join(repo, "plugins", "models"), dir)).toEqual(built);
    const addon = `pi_natives.${process.platform}-${process.arch}.node`;
    expect(readdirSync(built.dir).toSorted()).toEqual(["dist", "native", "package.json"]);
    expect(readdirSync(join(built.dir, "native"))).toEqual([addon]);
    expect(statSync(join(built.dir, "native", addon)).size).toBeGreaterThan(1024 * 1024);
  }, 60_000);
});
