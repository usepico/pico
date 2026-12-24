import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildPlugin } from "./build-plugin.ts";
import { fixtures, out, repo, roots, tempPackage } from "./test/plugin-package.ts";

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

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

// A plugin package whose entry is src/index.ts, with the given source, beside the given files.
const plugin = (index: string, more: Record<string, string> = {}) =>
  tempPackage({
    "package.json": JSON.stringify({ name: "@acme/plugin", exports: { ".": "./src/index.ts" } }),
    "src/index.ts": index,
    ...more,
  });

// Names files.ts, whose source is the given lines, in the package's pico.files.
const withHook = (pkg: string, lines: ReadonlyArray<string>) => {
  writeFileSync(join(pkg, "files.ts"), `${lines.join("\n")}\n`);
  const manifest = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8"));
  writeFileSync(
    join(pkg, "package.json"),
    JSON.stringify({ ...manifest, pico: { files: "./files.ts" } }),
  );
  return pkg;
};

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
    "bundles %s into <out>/<version>/ with the one effect copy its own directory resolves, also for kernel-api's imports of effect, beside a package.json naming its entry",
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
        pico: { entry: "dist/index.js" },
      });
      expect(effectCopies(readFileSync(join(built.dir, "dist", "index.js"), "utf8"))).toEqual([
        `effect@${effect}`,
      ]);
    },
    60_000,
  );

  it("builds once when nothing changes while it builds, so the files() of pico.files runs once", async () => {
    const calls = join(out(), "calls");
    const pkg = withHook(
      plugin(
        'import * as Effect from "effect/Effect";\nimport { text } from "./text.ts";\nexport default Effect.succeed(text);\n',
        {
          "src/text.ts": 'export const text = "deep";\n',
        },
      ),
      [
        'import { appendFileSync } from "node:fs";',
        "export const files = () => {",
        `  appendFileSync(${JSON.stringify(calls)}, "call\\n");`,
        "  return {};",
        "};",
      ],
    );
    const built = await buildPlugin(pkg, out());
    expect(readFileSync(calls, "utf8")).toBe("call\n");
    expect(readFileSync(join(built.dir, "dist", "index.js"), "utf8")).toContain('"deep"');
  }, 60_000);

  it("builds again from the entry package.json names when package.json changes while it builds", async () => {
    const pkg = plugin('export default "old main";\n', {
      "src/next.ts": 'export default "new main";\n',
      "files.ts": [
        'import { readFileSync, writeFileSync } from "node:fs";',
        'const manifest = new URL("package.json", import.meta.url);',
        "let calls = 0;",
        "export const files = () => {",
        "  calls += 1;",
        "  if (calls === 1)",
        "    writeFileSync(manifest, JSON.stringify({",
        '      ...JSON.parse(readFileSync(manifest, "utf8")),',
        '      exports: { ".": "./src/next.ts" },',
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
  }, 60_000);

  it("builds the entry's new import when files() of pico.files switches to it and deletes the old one with its directory", async () => {
    const pkg = withHook(
      plugin('export { text as default } from "./old/a.ts";\n', {
        "src/old/a.ts": 'export const text = "a";\n',
        "src/b.ts": 'export const text = "b";\n',
      }),
      [
        'import { rmSync, writeFileSync } from "node:fs";',
        "let calls = 0;",
        "export const files = () => {",
        "  calls += 1;",
        "  if (calls === 1) {",
        '    writeFileSync(new URL("src/index.ts", import.meta.url), \'export { text as default } from "./b.ts";\\n\');',
        '    rmSync(new URL("src/old", import.meta.url), { recursive: true });',
        "  }",
        "  return {};",
        "};",
      ],
    );
    const built = await buildPlugin(pkg, out());
    expect((await import(join(built.dir, "dist", "index.js"))).default).toBe("b");
  }, 60_000);

  it("builds when the entry's imports change in two builds and hold still in the third", async () => {
    const pkg = withHook(
      plugin('export { text as default } from "./a.ts";\n', {
        "src/a.ts": 'export const text = "a";\n',
        "src/b.ts": 'export const text = "b";\n',
        "src/c.ts": 'export const text = "c";\n',
      }),
      [
        'import { writeFileSync } from "node:fs";',
        'const next = ["./b.ts", "./c.ts"];',
        "export const files = () => {",
        "  const imported = next.shift();",
        "  if (imported !== undefined)",
        '    writeFileSync(new URL("src/index.ts", import.meta.url), `export { text as default } from "${imported}";\\n`);',
        "  return {};",
        "};",
      ],
    );
    const built = await buildPlugin(pkg, out());
    expect((await import(join(built.dir, "dist", "index.js"))).default).toBe("c");
  }, 60_000);

  it("builds again when package.json changes while it builds, though the directory of its entry is a link to outside the plugin", async () => {
    const outside = out();
    writeFileSync(join(outside, "index.ts"), 'export default "old main";\n');
    const pkg = tempPackage({
      "package.json": JSON.stringify({
        name: "@acme/plugin-linked",
        exports: { ".": "./lib/index.ts" },
        pico: { files: "./files.ts" },
      }),
      "src/next.ts": 'export default "new main";\n',
      "files.ts": [
        'import { readFileSync, writeFileSync } from "node:fs";',
        'const manifest = new URL("package.json", import.meta.url);',
        "let calls = 0;",
        "export const files = () => {",
        "  calls += 1;",
        "  if (calls === 1)",
        '    writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, "utf8")), exports: { ".": "./src/next.ts" } }));',
        "  return {};",
        "};",
        "",
      ].join("\n"),
    });
    symlinkSync(outside, join(pkg, "lib"));
    const built = await buildPlugin(pkg, out());
    expect(readFileSync(join(built.dir, "dist", "index.js"), "utf8")).toContain('"new main"');
  }, 60_000);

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

  it("builds a new version when the entry is a link that switches to another module the build already reads", async () => {
    const dir = out();
    const pkg = tempPackage({
      "package.json": JSON.stringify({
        name: "@acme/plugin-linked",
        exports: { ".": "./src/index.ts" },
      }),
      "src/a.ts": 'import "./b.ts";\nexport default "a";\n',
      "src/b.ts": 'import "./a.ts";\nexport default "b";\n',
    });
    symlinkSync("a.ts", join(pkg, "src", "index.ts"));
    const first = await buildPlugin(pkg, dir);
    rmSync(join(pkg, "src", "index.ts"));
    symlinkSync("b.ts", join(pkg, "src", "index.ts"));
    const switched = await buildPlugin(pkg, dir);
    expect(switched.version).not.toBe(first.version);
    const { default: entry } = await import(join(switched.dir, "dist", "index.js"));
    expect(entry).toBe("b");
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

  it("builds a new version when a module the entry requires through a require export condition changes", async () => {
    const dir = out();
    const pkg = plugin('const { text } = require("dep");\nexport default text;\n', {
      "node_modules/dep/package.json": JSON.stringify({
        name: "dep",
        exports: { ".": { import: "./import.js", require: "./require.js" } },
      }),
      "node_modules/dep/import.js": 'export const text = "import";\n',
      "node_modules/dep/require.js": 'exports.text = "one";\n',
    });
    const first = await buildPlugin(pkg, dir);
    expect(readFileSync(join(first.dir, "dist", "index.js"), "utf8")).toContain('"one"');
    writeFileSync(join(pkg, "node_modules", "dep", "require.js"), 'exports.text = "two";\n');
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

  it("builds pico/pi with this platform's pi-natives addon at native/, beside dist/ where its bundle loads pi-natives from", async () => {
    const dir = out();
    const built = await buildPlugin(join(repo, "plugins", "pi"), dir);
    const addon = `pi_natives.${process.platform}-${process.arch}.node`;
    expect(readdirSync(built.dir).toSorted()).toEqual(["dist", "native", "package.json"]);
    expect(readdirSync(join(built.dir, "native"))).toEqual([addon]);
    expect(statSync(join(built.dir, "native", addon)).size).toBeGreaterThan(1024 * 1024);
  }, 60_000);

  it("builds each plugin of this checkout whose package.json names a pico.files hook under one version, in this process and in a new one", async () => {
    const hooked = readdirSync(join(repo, "plugins"))
      .map((name) => join(repo, "plugins", name))
      .filter((dir) => {
        const manifest = join(dir, "package.json");
        return (
          existsSync(manifest) &&
          JSON.parse(readFileSync(manifest, "utf8")).pico?.files !== undefined
        );
      });
    expect(hooked).not.toEqual([]);
    for (const plugin of hooked) {
      const dir = out();
      const { version } = await buildPlugin(plugin, dir);
      const again = execFileSync(
        process.execPath,
        [join(import.meta.dirname, "build-plugin.ts"), plugin, "--out", dir],
        { encoding: "utf8", timeout: 60_000 },
      );
      expect({ plugin, version: again.trim() }).toEqual({ plugin, version });
    }
  }, 120_000);
});
