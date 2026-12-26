import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildPlugin } from "./build-plugin.ts";
import { out, repo, roots, tempPackage } from "./test/plugin-package.ts";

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

// The exports of a build's dist/ui.js, with this repo's effect where the window has its own.
const run = async (dir: string) => {
  symlinkSync(join(repo, "node_modules"), join(dir, "node_modules"));
  return import(join(dir, "dist", "ui.js"));
};

describe("buildPlugin with a ./ui export", () => {
  it("bundles the ./ui export into dist/ui.js beside dist/index.js, one browser module that leaves every import of effect to the window", async () => {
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
    const imports = new Bun.Transpiler({ loader: "js" }).scanImports(code);
    expect(imports.map(({ path }) => path).toSorted()).toEqual(["effect/Effect", "effect/ui/html"]);
    expect(code).not.toContain("node_modules/effect");
    expect((await run(built.dir)).ready).toBe("Todo ready");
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

  it("reads NODE_ENV where dist/index.js runs, and leaves no process.env in dist/ui.js, which a browser runs without a process", async () => {
    const built = await buildPlugin(
      withUi({
        "src/title.ts": "export const title = process.env.NODE_ENV;\n",
        "src/index.ts": "export default process.env.NODE_ENV;\n",
      }),
      out(),
    );
    const read = (file: string) => readFileSync(join(built.dir, "dist", file), "utf8");
    expect(read("index.js")).toContain("process.env.NODE_ENV");
    expect(read("ui.js")).not.toContain("process.env");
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

  it("builds a new version when a module only the ./ui export imports, where bun leaves it out of the bundle, changes", async () => {
    const dir = out();
    const pkg = withUi({
      "src/title.ts":
        'export const title = "Todo";\nif (false) Object.assign(globalThis, { load: () => import("./dead.ts") });\n',
      "src/dead.ts": 'export const dead = "one";\n',
    });
    const first = await buildPlugin(pkg, dir);
    writeFileSync(join(pkg, "src", "dead.ts"), 'export const dead = "two";\n');
    expect((await buildPlugin(pkg, dir)).version).not.toBe(first.version);
  }, 60_000);

  const importing = (module: string) =>
    `import * as m from "${module}";\nexport const title = String(m);\n`;
  const fromDep = (code: string) => ({
    "src/title.ts": 'export { title } from "dep";\n',
    "node_modules/dep/package.json": JSON.stringify({ name: "dep", main: "index.js" }),
    "node_modules/dep/index.js": code,
  });
  const notBuiltIn = (module: string) =>
    `${module}, which is built into Node; a browser has no such module`;

  it.each([
    [
      "node:fs, which bun would replace with an empty object",
      { "src/title.ts": importing("node:fs") },
      `src/title.ts imports ${notBuiltIn("node:fs")}`,
    ],
    [
      "fs, which bun would replace with an empty object",
      { "src/title.ts": importing("fs") },
      `src/title.ts imports ${notBuiltIn("fs")}`,
    ],
    [
      "events, which bun would replace with a polyfill",
      { "src/title.ts": importing("events") },
      `src/title.ts imports ${notBuiltIn("events")}`,
    ],
    [
      "node:os through a package",
      fromDep(importing("node:os")),
      `node_modules/dep/index.js imports ${notBuiltIn("node:os")}`,
    ],
    [
      "bun:sqlite",
      { "src/title.ts": importing("bun:sqlite") },
      `src/title.ts:1:20: Browser build cannot import Bun builtin: "bun:sqlite". When bundling for Bun, set target to 'bun'`,
    ],
    [
      "a module effect keeps to itself",
      { "src/title.ts": importing("effect/internal/core") },
      "src/title.ts imports effect/internal/core, which is not a public module of effect",
    ],
    [
      "a module effect does not have, through a package",
      fromDep(importing("effect/NotThere")),
      "node_modules/dep/index.js imports effect/NotThere, which is not a public module of effect",
    ],
    [
      "a module of effect that needs Node",
      { "src/title.ts": importing("effect/ui/html/HtmlServerVite") },
      "src/title.ts imports effect/ui/html/HtmlServerVite, which has no browser build: dist/ui/html/HtmlServerVite.js -> ",
    ],
    [
      "effect with require(), which a browser does not have",
      { "src/title.ts": 'export const title = String(require("effect/Effect"));\n' },
      "src/title.ts imports effect/Effect, which bun build leaves out of the bundle",
    ],
    [
      "a URL, which bun would leave out of the bundle",
      { "src/title.ts": importing("https://cdn.example.com/title.js") },
      "src/title.ts imports https://cdn.example.com/title.js, which bun build leaves out of the bundle",
    ],
    [
      "a module it names at run time",
      {
        "src/title.ts":
          'const page = "node:fs";\nexport const title = "Todo";\nObject.assign(globalThis, { load: () => import(page) });\n',
      },
      "src/title.ts calls import(page), which will not be bundled because its argument is not a string literal",
    ],
    [
      "a module it names at run time, after a string and a kept comment holding lines that start with //",
      {
        "src/title.ts": [
          "//! Copyright Acme",
          'const page = "node:fs";',
          "export const title = `Todo",
          "// src/ui.ts",
          "// missing-file",
          "`;",
          "Object.assign(globalThis, { load: () => import(page) });",
          "",
        ].join("\n"),
      },
      "src/title.ts calls import(page), which will not be bundled because its argument is not a string literal",
    ],
  ])(
    "refuses a ./ui export that imports %s, naming the package, the importing file and the module, and writes no version",
    async (_, files, refusal) => {
      const dir = out();
      await expect(buildPlugin(withUi(files), dir)).rejects.toThrow(
        `bundling src/ui.ts of @acme/plugin-ui failed:\n  ${refusal}`,
      );
      expect(readdirSync(dir)).toEqual([]);
    },
    60_000,
  );

  it("bundles a package whose name bun also gives a module of its own, such as ws, from the ./ui export's node_modules", async () => {
    const built = await buildPlugin(
      withUi({
        "src/title.ts": 'export { title } from "ws";\n',
        "node_modules/ws/package.json": JSON.stringify({
          name: "ws",
          exports: { ".": { browser: "./browser.js", default: "./index.js" } },
        }),
        "node_modules/ws/browser.js": 'export const title = "from ws";\n',
        "node_modules/ws/index.js": 'export const title = "from ws for node";\n',
      }),
      out(),
    );
    expect((await run(built.dir)).ready).toBe("from ws ready");
  }, 60_000);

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

describe("buildPlugin with CSS Modules in its ./ui export", () => {
  const styled = (css: Record<string, string>, imports = Object.keys(css)) =>
    withUi({
      "src/title.ts": [
        ...imports.map((file, at) => `import s${at} from "./${file.slice("src/".length)}";`),
        `export const title = JSON.stringify([${imports.map((_, at) => `s${at}`).join(", ")}]);`,
        "",
      ].join("\n"),
      ...css,
    });

  const stylesheetOf = async (dir: string) => {
    const module = await run(dir);
    return { classes: JSON.parse(module.title), css: module["pico/ui/stylesheet"] };
  };

  it("bundles the classes scoped to the package into dist/ui.js, alone in dist, and exports the CSS of every module in import order as pico/ui/stylesheet", async () => {
    const built = await buildPlugin(
      styled({
        "src/b.module.css": ".row:hover { background: var(--muted); }",
        "src/a.module.css": ".row { color: var(--destructive); }",
      }),
      out(),
    );
    expect(readdirSync(join(built.dir, "dist")).toSorted()).toEqual(["index.js", "ui.js"]);
    const { classes, css } = await stylesheetOf(built.dir);
    const [b, a] = classes.map(({ row }: { readonly row: string }) => row);
    expect(b).toMatch(/^acme_plugin-ui__[0-9a-f]{16}_row$/u);
    expect(a).toMatch(/^acme_plugin-ui__[0-9a-f]{16}_row$/u);
    expect(a).not.toBe(b);
    expect(css).toBe(`.${b}:hover{background:var(--muted)}.${a}{color:var(--destructive)}`);
  }, 60_000);

  it("exports no stylesheet from a ./ui export that imports no CSS", async () => {
    const built = await buildPlugin(withUi(), out());
    expect(Object.keys(await run(built.dir))).not.toContain("pico/ui/stylesheet");
  }, 60_000);

  it("builds a new version when a CSS module of the ./ui export changes", async () => {
    const dir = out();
    const pkg = styled({ "src/a.module.css": ".row { color: var(--primary); }" });
    const first = await buildPlugin(pkg, dir);
    writeFileSync(join(pkg, "src", "a.module.css"), ".row { color: var(--destructive); }");
    const changed = await buildPlugin(pkg, dir);
    expect(changed.version).not.toBe(first.version);
    expect((await stylesheetOf(changed.dir)).css).toContain("var(--destructive)");
  }, 60_000);

  // This repo's node_modules, with lightningcss copied and its version set to version.
  const withLightningcss = (version: string) => (to: string) => {
    const real = realpathSync(join(repo, "node_modules", "lightningcss"));
    mkdirSync(to);
    for (const from of [dirname(real), join(repo, "node_modules")])
      for (const name of readdirSync(from))
        if (name !== "lightningcss" && !existsSync(join(to, name)))
          symlinkSync(join(from, name), join(to, name));
    for (const each of readdirSync(real, { recursive: true, withFileTypes: true })) {
      const at = join(to, "lightningcss", relative(real, join(each.parentPath, each.name)));
      if (each.isDirectory()) mkdirSync(at, { recursive: true });
      else {
        mkdirSync(dirname(at), { recursive: true });
        copyFileSync(join(each.parentPath, each.name), at);
      }
    }
    const manifest = join(to, "lightningcss", "package.json");
    writeFileSync(
      manifest,
      JSON.stringify({ ...JSON.parse(readFileSync(manifest, "utf8")), version }),
    );
  };

  // A copy of these scripts, depth directories down, whose CSS compiler ends with change and whose
  // node_modules is this repo's or the one modules makes.
  const builderCopy = ({
    change = "",
    depth = 0,
    modules = (to: string) => symlinkSync(join(repo, "node_modules"), to),
  }: {
    readonly change?: string;
    readonly depth?: number;
    readonly modules?: (to: string) => void;
  } = {}) => {
    const root = join(out(), ...Array.from({ length: depth }, (_, at) => `level-${at}`));
    for (const dir of ["scripts", "scripts/bundle", "plugins/ui/page/scripts"]) {
      mkdirSync(join(root, dir), { recursive: true });
      for (const file of readdirSync(join(repo, dir)).filter((name) => name.endsWith(".ts")))
        copyFileSync(join(repo, dir, file), join(root, dir, file));
    }
    modules(join(root, "node_modules"));
    appendFileSync(join(root, "scripts", "bundle", "ui-css.ts"), change);
    return join(root, "scripts", "build-plugin.ts");
  };

  it("builds the same version from copies of the same scripts at any depth, and a new one when the CSS compiler or the version of lightningcss changes", async () => {
    const pkg = styled({ "src/a.module.css": ".row { color: var(--primary); }" });
    const versionBy = async (builder: string): Promise<string> =>
      (await import(builder))
        .buildPlugin(pkg, out())
        .then(({ version }: { version: string }) => version);
    const first = await versionBy(builderCopy());
    expect(await versionBy(builderCopy({ depth: 3 }))).toBe(first);
    expect(await versionBy(builderCopy({ modules: withLightningcss("1.33.0") }))).toBe(first);
    expect(await versionBy(builderCopy({ change: "\nexport const another = 1;\n" }))).not.toBe(
      first,
    );
    expect(await versionBy(builderCopy({ modules: withLightningcss("1.33.1") }))).not.toBe(first);
  }, 60_000);

  it.each([
    ["div { color: var(--foreground) }", `src/a.module.css:1:1: the selector "div" has no class`],
    [
      "@import url(a.css);\n.a { color: var(--foreground) }",
      "src/a.module.css:1:1: @import is not allowed in plugin CSS",
    ],
    ["@layer x {}", "src/a.module.css:1:1: @layer is not allowed in plugin CSS"],
    [".a { color: #ff0000 }", "src/a.module.css:1:1: the color #ff0000 is a literal"],
    [".a { color: red }", "src/a.module.css:1:1: the color #ff0000 is a literal"],
    [
      ".a { background: url(x.png) }",
      "src/a.module.css:1:18: url(x.png): a UI bundle ships no assets",
    ],
  ])(
    "refuses a CSS module holding %s, naming the package, the file and the rule, and writes no version",
    async (source, refusal) => {
      const dir = out();
      await expect(buildPlugin(styled({ "src/a.module.css": source }), dir)).rejects.toThrow(
        `bundling src/ui.ts of @acme/plugin-ui failed:\n  ${refusal}`,
      );
      expect(readdirSync(dir)).toEqual([]);
    },
    60_000,
  );

  it("refuses a ./ui export that imports plain CSS, naming the package and the line of the import, not of an earlier string that names the same file, and writes no version", async () => {
    const dir = out();
    const pkg = withUi({
      "src/title.ts": 'export const title = "./x.css";\nimport "./x.css";\n',
      "src/x.css": ".a { color: var(--foreground) }",
    });
    await expect(buildPlugin(pkg, dir)).rejects.toThrow(
      "bundling src/ui.ts of @acme/plugin-ui failed:\n  src/title.ts:2 imports ./x.css, which is plain CSS and would style all of pico; a UI may import only CSS Modules, so name it *.module.css",
    );
    expect(readdirSync(dir)).toEqual([]);
  }, 60_000);
});
