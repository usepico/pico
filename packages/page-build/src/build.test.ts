import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { services, setup } from "../test/release.ts";

const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

const lib = (index: string) => ({
  "node_modules/lib/package.json": '{ "name": "lib", "main": "index.js" }',
  "node_modules/lib/index.js": index,
});

describe("a page", () => {
  it.effect(
    "holds pico's front end and each plugin's page half as files that page.json lists by sha256, on one effect whatever a plugin's own folder has, and none names the machine it was built on",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { build, content, home, page, root, run, user } = yield* setup;
        const paths = yield* user("paths", {
          ...lib("exports.at = [__dirname, __filename]; exports.mode = process.env.NODE_ENV;\n"),
          "node_modules/esm/package.json":
            '{ "name": "esm", "type": "module", "exports": "./i.js" }',
          "node_modules/esm/i.js": `import * as Effect from "effect/Effect";
export const same = () => Effect.succeed === globalThis.windowSucceed;
export const at = [import.meta.dir, import.meta.dirname, import.meta.path, import.meta.filename, import.meta.file];
`,
          "node_modules/effect/package.json":
            '{ "name": "effect", "type": "module", "exports": { "./*": "./dist/*.js" } }',
          "node_modules/effect/dist/Effect.js": "export const succeed = 1;\n",
          "ui.ts": `import * as Effect from "effect/Effect";
import { at, same } from "esm";
import lib from "lib";
export default { at: [...at, ...lib.at], mode: lib.mode, same: [same(), Effect.succeed === globalThis.windowSucceed] };
`,
        });
        const jsx = yield* user("jsx", {
          "node_modules/react/package.json": '{ "name": "react" }',
          "node_modules/react/jsx-runtime.js": "exports.jsx = (tag) => `made <${tag}>`;\n",
          "node_modules/react/jsx-dev-runtime.js":
            'exports.jsxDEV = () => "a development build";\n',
          "ui.tsx": "export default <p>Hello</p>;\n",
        });
        const { id, failed } = yield* build([paths, jsx]);
        expect(failed).toStrictEqual([]);
        expect(yield* content(id)).toStrictEqual({
          id,
          plugins: [
            {
              package: "@usepico/clock-ui",
              entry: "plugin.@usepico+clock-ui.js",
              id: expect.any(String),
            },
            { package: "@me/paths", entry: "plugin.@me+paths.js", id: expect.any(String) },
            { package: "@me/jsx", entry: "plugin.@me+jsx.js", id: expect.any(String) },
          ],
        });
        const { version, shells } = yield* page(id);
        expect(version).toBe("v1");
        const dir = `${home}/page/${id}/desktop`;
        expect(shells.desktop.map(({ path }) => path).toSorted()).toStrictEqual(
          (yield* fs.readDirectory(dir)).toSorted(),
        );
        for (const file of shells.desktop) {
          const bytes = yield* fs.readFile(`${dir}/${file.path}`);
          expect([file.sha256, file.size]).toStrictEqual([sha256(bytes), bytes.length]);
          expect(new TextDecoder().decode(bytes)).not.toContain(root);
        }
        const typeOf = (path: string) => shells.desktop.find((file) => file.path === path)?.type;
        expect([typeOf("index.html"), typeOf("worker.js"), typeOf("some.wasm")]).toStrictEqual([
          "text/html; charset=utf-8",
          "text/javascript; charset=utf-8",
          "application/wasm",
        ]);
        const plugins = yield* run(id);
        expect(plugins["@me/paths"]?.["default"]).toStrictEqual({
          at: Array.from({ length: 7 }, () => "/"),
          mode: "production",
          same: [true, true],
        });
        expect(plugins["@me/jsx"]?.["default"]).toBe("made <p>");
        expect((yield* fs.stat(`${home}/page`)).mode & 0o777).toBe(0o700);
      }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect(
    "gives a plugin the CSS of the modules it imports, in the order they run, with class names of its own",
    () =>
      Effect.gen(function* () {
        const { build, run, user } = yield* setup;
        const styled = (folder: string) =>
          user(folder, {
            "ui.ts":
              'import part from "./part.ts";\nimport own from "./own.module.css";\nexport default [part, own];\n',
            "part.ts": 'import css from "./part.module.css";\nexport default css;\n',
            "own.module.css": ".row { order: 2 }",
            "part.module.css": ".row { order: 1 }",
          });
        const { id } = yield* build([yield* styled("a"), yield* styled("b")]);
        const plugins = yield* run(id);
        const names = ["@me/a", "@me/b"].map((pkg) => {
          const [part, own] = (plugins[pkg]?.["default"] ?? []) as ReadonlyArray<{ row: string }>;
          expect(plugins[pkg]?.["pico/ui/stylesheet"]).toBe(
            `.${part?.row}{order:1}.${own?.row}{order:2}`,
          );
          return [part?.row, own?.row];
        });
        expect(new Set(names.flat()).size).toBe(4);
        expect(plugins["@usepico/clock-ui"]?.["pico/ui/stylesheet"]).toBeUndefined();
      }).pipe(Effect.scoped, Effect.provide(services)),
  );
});

describe("the id of a page", () => {
  it.effect(
    "stays when nothing the page is made of changed, and changes with each file it is made of, the plugins in it and pico's version",
    () =>
      Effect.gen(function* () {
        const { build, edit, user } = yield* setup;
        const note = yield* user("note", {
          ...lib("exports.lib = 1;\n"),
          "index.ts": "export default 1;\n",
          "ui.ts":
            'import "./note.module.css";\nimport { lib } from "lib";\nimport words from "./words.md" with { type: "text" };\nexport default [lib, words];\n',
          "note.module.css": ".a { order: 1 }",
          "words.md": "one",
        });
        const idOf = (...given: Parameters<typeof build>) =>
          Effect.map(build(...given), (page) => page.id);
        const first = yield* idOf([note]);
        yield* edit("note", { "index.ts": "export default 2;\n" });
        expect(yield* idOf([note])).toBe(first);
        const ids = [first, yield* idOf([]), yield* idOf([note], "v2")];
        for (const change of [
          { "words.md": "two" },
          { "note.module.css": ".a { order: 2 }" },
          { "node_modules/lib/index.js": "exports.lib = 2;\n" },
        ]) {
          yield* edit("note", change);
          ids.push(yield* idOf([note]));
        }
        ids.push(yield* idOf([{ ...note, package: "@me/renamed" }]));
        expect(new Set(ids).size).toBe(ids.length);
      }).pipe(Effect.scoped, Effect.provide(services)),
    30_000,
  );
});

describe("the id of a plugin in a page", () => {
  it.effect(
    "stays while other plugins change, come and go, and changes with the files of its own page half and pico's version",
    () =>
      Effect.gen(function* () {
        const { build, content, edit, user } = yield* setup;
        const note = yield* user("note", { "ui.ts": "export default 1;\n" });
        const other = yield* user("other", { "ui.ts": "export default 1;\n" });
        const idOf = (...given: Parameters<typeof build>) =>
          Effect.gen(function* () {
            const { id } = yield* build(...given);
            const { plugins } = yield* content(id);
            return plugins.find((each) => each.package === "@me/note")?.id;
          });
        const first = yield* idOf([note, other]);
        yield* edit("other", { "ui.ts": "export default 2;\n" });
        expect([yield* idOf([note, other]), yield* idOf([note])]).toStrictEqual([first, first]);
        const next = yield* idOf([note], "v2");
        yield* edit("note", { "ui.ts": "export default 2;\n" });
        expect(new Set([first, next, yield* idOf([note])]).size).toBe(3);
      }).pipe(Effect.scoped, Effect.provide(services)),
    30_000,
  );
});

const refused: Readonly<
  Record<string, readonly [Readonly<Record<string, string>>, string | RegExp]>
> = {
  "imports a module built into Node": [
    {
      "ui.ts":
        '// from "node:fs"\nexport const name = "node:fs";\nimport { readFileSync } from "node:fs";\nexport default readFileSync;\n',
    },
    "ui.ts:3: imports node:fs, which is built into Node; a browser has no such module",
  ],
  "imports a package that needs Node": [
    { ...lib('exports.os = require("node:os");\n'), "ui.ts": 'export { default } from "lib";\n' },
    "ui.ts:1: imports lib, which needs node:os; a browser has no such module",
  ],
  "imports a module Bun has a polyfill for, by its bare name": [
    { "ui.ts": 'import { EventEmitter } from "events";\nexport default EventEmitter;\n' },
    "ui.ts:1: imports events, which is built into Node; a browser has no such module",
  ],
  "imports a module of effect that needs Node": [
    {
      "ui.ts": 'import * as Server from "effect/ui/html/HtmlServerVite";\nexport default Server;\n',
    },
    /^ui\.ts:1: imports effect\/ui\/html\/HtmlServerVite, which needs node:[\w/]+; a browser has no such module$/u,
  ],
  "imports from the web": [
    { "ui.ts": 'export { default } from "https://example.com/x.js";\n' },
    "ui.ts:1: imports https://example.com/x.js, which is not on this machine; a page loads only what its build found",
  ],
  "imports a file that is missing": [
    { "ui.ts": 'export { default } from "./gone.ts";\n' },
    'ui.ts:1:25: Could not resolve: "./gone.ts"',
  ],
  "imports plain CSS": [
    { "ui.ts": 'import "./all.css";\nexport default 1;\n', "all.css": "p { color: red }" },
    "ui.ts:1 imports ./all.css, which is plain CSS and would style all of pico; a UI may import only CSS Modules, so name it *.module.css",
  ],
  "has CSS that reaches outside it": [
    {
      "ui.ts": 'import css from "./a.module.css";\nexport default css;\n',
      "a.module.css": "p { order: 1 }",
    },
    'a.module.css:1:1: the selector "p" has no class of its own',
  ],
};

describe("a user's plugin whose page half cannot be in the page", () => {
  it.effect.each(Object.keys(refused))(
    "is left out with the reason, while the others and pico's own stay: one that %s",
    (what) =>
      Effect.gen(function* () {
        const [files, reason] = refused[what] ?? [{}, ""];
        const { build, content, user } = yield* setup;
        const good = yield* user("good", { "ui.ts": "export default 1;\n" });
        const { id, failed } = yield* build([good, yield* user("bad", files)]);
        expect(failed).toStrictEqual([
          {
            package: "@me/bad",
            reason: expect.stringMatching(
              typeof reason === "string" ? new RegExp(`^${RegExp.escape(reason)}`, "u") : reason,
            ),
          },
        ]);
        expect((yield* content(id)).plugins.map((plugin) => plugin.package)).toStrictEqual([
          "@usepico/clock-ui",
          "@me/good",
        ]);
      }).pipe(Effect.scoped, Effect.provide(services)),
  );
});
