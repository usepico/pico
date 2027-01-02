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
    "runs a plugin's page half on the phone's one copy of effect, whatever its own folder has",
    () =>
      Effect.gen(function* () {
        const { build, home, ownEffectFiles, user } = yield* setup;
        const same = yield* user("same", {
          ...ownEffectFiles,
          "ui.ts": `import * as Effect from "effect/Effect";
export default Effect.succeed === Reflect.get(globalThis, "phoneSucceed");
`,
        });
        const { id } = yield* build([same]);
        const dir = `${home}/page/${id}/phone`;
        yield* Effect.promise(() => import(`${dir}/page.js`));
        const module = yield* Effect.promise(() => import(`${dir}/plugin.@me+same.js`));
        expect(module.default).toBe(true);
      }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect(
    "builds the desktop's page and the phone's in one build: a plugin's module is the same file in both, and each shell has every file its page.js imports",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { build, home, page, user } = yield* setup;
        const { id } = yield* build([yield* user("todo", { "ui.ts": "export default 1;\n" })]);
        const { shells } = yield* page(id);
        const shaOf = (name: "desktop" | "phone", path: string) =>
          shells[name].find((file) => file.path === path)?.sha256;
        expect(shaOf("phone", "plugin.@me+todo.js")).toBe(shaOf("desktop", "plugin.@me+todo.js"));
        expect(shaOf("phone", "plugin.@me+todo.js")).toBeDefined();
        for (const name of ["desktop", "phone"] as const) {
          const text = new TextDecoder().decode(
            yield* fs.readFile(`${home}/page/${id}/${name}/page.js`),
          );
          const imported = [...text.matchAll(/from"\.\/(chunk-[a-z0-9]+\.js)"/gu)].map(
            ([, file]) => file,
          );
          expect(imported.length).toBeGreaterThan(0);
          for (const file of imported) expect(shaOf(name, file ?? "")).toBeDefined();
        }
      }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect(
    "has a directory for the phone beside the desktop's, as whole as that one, listed in page.json, with the same plugins in its index.html and each plugin's module beside it",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { build, content, home, page, phoneContent, user } = yield* setup;
        const { id } = yield* build([yield* user("todo", { "ui.ts": "export default 1;\n" })]);
        const { shells } = yield* page(id);
        const dir = `${home}/page/${id}/phone`;
        expect(shells.phone.map(({ path }) => path).toSorted()).toStrictEqual(
          (yield* fs.readDirectory(dir)).toSorted(),
        );
        for (const file of shells.phone) {
          const bytes = yield* fs.readFile(`${dir}/${file.path}`);
          expect([file.sha256, file.size]).toStrictEqual([sha256(bytes), bytes.length]);
        }
        const desktop = yield* content(id);
        const phone = yield* phoneContent(id);
        expect(phone).toStrictEqual(desktop);
        expect(shells.phone.map(({ path }) => path)).toContain("plugin.@me+todo.js");
        expect(shells.phone.map(({ path }) => path)).toContain("page.js");
        expect(new TextDecoder().decode(yield* fs.readFile(`${dir}/page.js`))).toContain(
          "phoneSucceed",
        );
        expect(
          new TextDecoder().decode(yield* fs.readFile(`${home}/page/${id}/desktop/page.js`)),
        ).not.toContain("phoneSucceed");
      }).pipe(Effect.scoped, Effect.provide(services)),
  );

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
        const { version, shells, code } = yield* page(id);
        expect(version).toBe("v1");
        const dir = `${home}/page/${id}/desktop`;
        expect(code.desktop.map(({ path }) => path)).toStrictEqual(["program.bin"]);
        expect(shells.desktop.map(({ path }) => path)).not.toContain("program.bin");
        expect(code.phone).toStrictEqual([]);
        expect(
          [...shells.desktop, ...code.desktop].map(({ path }) => path).toSorted(),
        ).toStrictEqual((yield* fs.readDirectory(dir)).toSorted());
        for (const file of [...shells.desktop, ...code.desktop]) {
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
        expect(new TextDecoder().decode(yield* fs.readFile(`${dir}/made.bin`))).toBe(
          "bytes of a shell",
        );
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
    "has a file a plugin imports by its address in both shells as it is, and a .mjs one with the type a module worker starts from",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { build, home, page, run, user } = yield* setup;
        const text = "export const kept = 'as   written';\n";
        const { id } = yield* build([
          yield* user("worker", {
            "ui.ts": 'import at from "./count.mjs" with { type: "file" };\nexport default at;\n',
            "count.mjs": text,
          }),
        ]);
        const named = (yield* run(id))["@me/worker"]?.["default"];
        const { shells } = yield* page(id);
        for (const name of ["desktop", "phone"] as const) {
          const file = shells[name].find(({ path }) => `./${path}` === named);
          expect(file?.type).toBe("text/javascript; charset=utf-8");
          expect(yield* fs.readFileString(`${home}/page/${id}/${name}/${file?.path}`)).toBe(text);
        }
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

describe("two plugins with one package at two versions", () => {
  it.effect("each keep the CSS of their own", () =>
    Effect.gen(function* () {
      const { build, run, user } = yield* setup;
      const styled = (folder: string, order: number) =>
        user(folder, {
          ...lib("export { default } from './lib.module.css';\n"),
          "node_modules/lib/lib.module.css": `.row { order: ${order} }`,
          "ui.ts": 'export { default } from "lib";\n',
        });
      const { id } = yield* build([yield* styled("a", 1), yield* styled("b", 2)]);
      const plugins = yield* run(id);
      const [a, b] = ["@me/a", "@me/b"].map((pkg) => {
        const { row } = (plugins[pkg]?.["default"] ?? {}) as { readonly row?: string };
        return { row, css: plugins[pkg]?.["pico/ui/stylesheet"] };
      });
      expect([a?.css, b?.css]).toStrictEqual([`.${a?.row}{order:1}`, `.${b?.row}{order:2}`]);
      expect(a?.row).not.toBe(b?.row);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );
});

const damages: Readonly<Record<string, readonly [string, ((text: string) => string) | undefined]>> =
  {
    "whose page.json is damaged": ["page.json", (text) => text.slice(0, -10)],
    "whose page.json is another page's": [
      "page.json",
      (text) => text.replace(/"id":"[0-9a-f]{12}"/u, '"id":"aaaaaaaaaaaa"'),
    ],
    "without its page.json": ["page.json", undefined],
    "without its index.html": ["desktop/index.html", undefined],
    "without its page.js": ["desktop/page.js", undefined],
    "whose page.js is cut": ["desktop/page.js", (text) => text.slice(0, -10)],
    "whose page.js has other text": ["desktop/page.js", (text) => text.replaceAll("e", "a")],
    "without the phone's page.js": ["phone/page.js", undefined],
    "whose phone page.js is cut": ["phone/page.js", (text) => text.slice(0, -10)],
    "whose desktop program is cut": ["desktop/program.bin", (text) => text.slice(0, -5)],
  };

describe("a page that a start builds again", () => {
  it.effect("stays as it is while it is whole, as a window may have it open", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { build, home } = yield* setup;
      const { id } = yield* build([]);
      const file = `${home}/page/${id}/desktop/page.js`;
      const before = yield* fs.stat(file);
      expect((yield* build([])).id).toBe(id);
      expect((yield* fs.stat(file)).ino).toStrictEqual(before.ino);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect.each(Object.keys(damages))("is made whole: one %s", (what) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const [path, damaged] = damages[what] ?? ["", undefined];
      const { build, content, home, page } = yield* setup;
      const { id } = yield* build([]);
      const file = `${home}/page/${id}/${path}`;
      const text = yield* fs.readFileString(file);
      if (damaged === undefined) yield* fs.remove(file);
      else {
        expect(damaged(text)).not.toBe(text);
        yield* fs.writeFileString(file, damaged(text));
      }
      expect((yield* build([])).id).toBe(id);
      expect((yield* content(id)).id).toBe(id);
      const { id: listed, shells, code } = yield* page(id);
      expect(listed).toBe(id);
      for (const each of [...shells.desktop, ...code.desktop])
        expect(sha256(yield* fs.readFile(`${home}/page/${id}/desktop/${each.path}`))).toBe(
          each.sha256,
        );
      for (const each of shells.phone)
        expect(sha256(yield* fs.readFile(`${home}/page/${id}/phone/${each.path}`))).toBe(
          each.sha256,
        );
      expect(yield* fs.readDirectory(`${home}/page`)).toStrictEqual([id]);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );
});

const pair = (chosen: string) => ({
  "node_modules/pair/package.json": JSON.stringify({
    name: "pair",
    exports: { "./a": "./a.js", "./b": "./b.js", "./chosen": `./${chosen}.js` },
  }),
});

describe("the id of a page", () => {
  it.effect(
    "stays when nothing the page is made of changed, and changes with each file it is made of, the plugins in it and pico's version",
    () =>
      Effect.gen(function* () {
        const { build, edit, user } = yield* setup;
        const note = yield* user("note", {
          ...lib("exports.lib = 1;\n"),
          ...pair("a"),
          "node_modules/pair/a.js": 'export default "a";\n',
          "node_modules/pair/b.js": 'export default "b";\n',
          "index.ts": "export default 1;\n",
          "ui.ts":
            'import "./note.module.css";\nimport { lib } from "lib";\nimport a from "pair/a";\nimport b from "pair/b";\nimport chosen from "pair/chosen";\nimport words from "./words.md" with { type: "text" };\nexport default [lib, a, b, chosen, words];\n',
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
          pair("b"),
        ]) {
          yield* edit("note", change);
          ids.push(yield* idOf([note]));
        }
        ids.push(yield* idOf([{ ...note, package: "@me/renamed" }]));
        // Both files are in the page whichever of them ./ui names.
        yield* edit("note", {
          "a.ts": 'import "./b.ts";\nexport default "a";\n',
          "b.ts": 'import "./a.ts";\nexport default "b";\n',
        });
        for (const file of ["a.ts", "b.ts"])
          ids.push(yield* idOf([{ ...note, ui: `${note.dir}/${file}` }]));
        expect(new Set(ids).size).toBe(ids.length);
      }).pipe(Effect.scoped, Effect.provide(services)),
    30_000,
  );
});

describe("a file saved while its page builds", () => {
  it.effect("is in the page of the next start, whichever text this one got", () =>
    Effect.gen(function* () {
      const { build, run, saveDuringBuild, user } = yield* setup;
      const note = yield* user("note", { "ui.ts": 'export default "old";\n' });
      const textIn = (id: string) =>
        Effect.map(run(id), (plugins) => plugins["@me/note"]?.["default"]);
      yield* saveDuringBuild(note.ui, 'export default "new";\n');
      const during = yield* build([note]);
      expect(yield* textIn(during.id)).toBe("old");
      const next = yield* build([note]);
      expect(yield* textIn(next.id)).toBe("new");
      expect((yield* build([note])).id).toBe(next.id);
    }).pipe(Effect.scoped, Effect.provide(services)),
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
  "imports a module built into Node on several lines": [
    {
      "ui.ts": 'export const load = () =>\n  import(\n    "node:fs"\n  );\nexport default load;\n',
    },
    "ui.ts:3: imports node:fs, which",
  ],
  "imports a module built into Node in a way no line is found for": [
    { "ui.ts": 'export default () => import(/* later */ "node:fs");\n' },
    "ui.ts: imports node:fs, which",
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

const macro = '"./macro.ts"';
const macros: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "with an attribute": {
    "ui.ts": `import { run } from ${macro} with { type: "macro" };\nexport default run();\n`,
  },
  "with an attribute in single quotes, on lines of its own": {
    "ui.ts": `import {\n  run,\n} from ${macro} with {\n  type: 'macro',\n};\nexport default run();\n`,
  },
  "with an attribute whose word is escaped": {
    "ui.ts": `import { run } from ${macro} with { type: "\\x6dacro" };\nexport default run();\n`,
  },
  "with an assertion": {
    "ui.ts": `import { run } from ${macro} assert { type: "macro" };\nexport default run();\n`,
  },
  "with a URL": { "ui.ts": 'import { run } from "macro:./macro.ts";\nexport default run();\n' },
  "through a namespace": {
    "ui.ts": `import * as all from ${macro} with { type: "macro" };\nexport default all.run();\n`,
  },
  "only in production": {
    "ui.ts": `import { run } from ${macro} with { type: "macro" };\nexport default process.env.NODE_ENV === "production" ? run() : 0;\n`,
  },
  "in a file that only an attribute makes a module": {
    "ui.ts": 'import value from "./value.txt" with { type: "ts" };\nexport default value;\n',
    "value.txt": `import { run } from ${macro} with { type: "macro" };\nexport default <number>run();\n`,
  },
  "in a component": {
    "ui.ts": 'export { default } from "./part.tsx";\n',
    "part.tsx": `import { run } from ${macro} with { type: "macro" };\nexport default () => <p>{run()}</p>;\n`,
    "node_modules/react/package.json": '{ "name": "react" }',
    "node_modules/react/jsx-runtime.js": "exports.jsx = (tag) => tag;\n",
  },
};

describe("a user's plugin that calls a Bun macro", () => {
  it.effect.each(Object.keys(macros))(
    "is left out with the file and line, before the macro runs, while the others stay: %s",
    (what) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { build, content, root, user } = yield* setup;
        const good = yield* user("good", { "ui.ts": "export default 1;\n" });
        const bad = yield* user("bad", {
          ...macros[what],
          "macro.ts": `export const run = async () => {\n  await Bun.write("${root}/ran", "");\n  return 1;\n};\n`,
        });
        const { id, failed } = yield* build([good, bad]);
        expect(failed).toStrictEqual([
          {
            package: "@me/bad",
            reason: expect.stringMatching(
              /^(?:ui\.ts|value\.txt|part\.tsx):[2-6]:\d+: calls a Bun macro, /u,
            ),
          },
        ]);
        expect((yield* content(id)).plugins.map((plugin) => plugin.package)).toContain("@me/good");
        expect(yield* fs.exists(`${root}/ran`)).toBe(false);
      }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect("only in a comment or a text is not one", () =>
    Effect.gen(function* () {
      const { build, run, user } = yield* setup;
      const text = `import { run } from './macro.ts' with { type: 'macro' }; run();`;
      const says = yield* user("says", {
        "ui.ts": `// ${text}\nimport { run } from ${macro};\nexport default [run(), "${text}"];\n`,
        "macro.ts": "export const run = () => 1;\n",
      });
      const { id, failed } = yield* build([says]);
      expect(failed).toStrictEqual([]);
      expect((yield* run(id))["@me/says"]?.["default"]).toStrictEqual([1, text]);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );
});
