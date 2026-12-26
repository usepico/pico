import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  chosenOff,
  exists,
  fixture,
  makeDirWithMode,
  off,
  on,
  readFile,
  reportOf,
  tempHome,
  writeFile,
  writeToml,
} from "../../test/host.ts";
import { link, manifest, named, plugin, rowsOf } from "../../test/user-plugins.ts";

const entryRule = (key: string) =>
  `package.json: exports["${key}"] must be the path of a .ts or .tsx file in the folder, such as "./src/index.ts"`;

describe("the folders in user/plugins/", () => {
  it.effect(
    "each load the plugin their package.json names, also through a link, and an editor finds the release's tsconfig.json above them",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        yield* plugin(home, "mine");
        yield* link(fixture("plugin-quiet"), `${home}/user/plugins/elsewhere`);
        const report = yield* reportOf(home, []);
        expect(report).toStrictEqual({
          plugins: [
            { package: "@acme/plugin-quiet", name: "acme/quiet", status: on },
            { package: "@me/mine", name: "me/mine", status: on },
          ],
          warnings: [],
        });
        expect(yield* readFile(`${home}/user/plugins/tsconfig.json`)).toMatch(
          /^\/\/ pico writes this file each time it starts\.\n\{\n {2}"extends": "\/.+\/tsconfig\.json"\n\}\n$/u,
        );
      }).pipe(Effect.scoped),
  );

  it.effect("are not made, nor is anything else, in a home without user/plugins/", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      expect(yield* rowsOf(home)).toEqual([]);
      expect(yield* exists(`${home}/user`)).toBe(false);
      expect(yield* exists(`${home}/cache`)).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "are plugins only with a package.json: another folder, a plain file, a hidden folder and node_modules are left out",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const plugins = `${home}/user/plugins`;
        yield* writeFile(`${plugins}/shared/index.ts`, "export {};\n");
        yield* writeFile(`${plugins}/.DS_Store`, "");
        yield* writeFile(`${plugins}/notes.txt`, "");
        for (const folder of [".hidden", "node_modules"])
          yield* writeFile(`${plugins}/${folder}/package.json`, "{");
        expect(yield* rowsOf(home)).toEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "that cannot be used are each off under their package name, or their folder without one, with the file and the reason, and stop no other plugin",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const plugins = `${home}/user/plugins`;
        const unusable: Readonly<Record<string, readonly [text: string, reason: string]>> = {
          "user/plugins/a-json": ["{", "package.json: JSON Parse error: Expected '}'"],
          "user/plugins/b-name": ["{}", "package.json: name: Missing key"],
          "user/plugins/c-name": [
            manifest("Not A Name"),
            'package.json: "Not A Name" is not a valid npm package name',
          ],
          "@me/d-none": ['{"name": "@me/d-none"}', entryRule(".")],
          "@me/e-js": [manifest("@me/e-js", { ".": "./index.js" }), entryRule(".")],
          "@me/f-types": [manifest("@me/f-types", { ".": "./index.d.ts" }), entryRule(".")],
          "@me/g-outside": [
            manifest("@me/g-outside", { ".": "./../good/index.ts" }),
            entryRule("."),
          ],
          "@me/h-conditions": [
            manifest("@me/h-conditions", { ".": { default: "./index.ts" } }),
            entryRule("."),
          ],
          "@me/i-gone": [
            manifest("@me/i-gone", { ".": "./gone.ts" }),
            'package.json: exports["."] is ./gone.ts, which is not a file',
          ],
          "@me/j-ui": [
            manifest("@me/j-ui", { ".": "./index.ts", "./ui": "./ui.js" }),
            entryRule("./ui"),
          ],
        };
        for (const [row, [text]] of Object.entries(unusable))
          yield* plugin(home, row.slice(row.lastIndexOf("/") + 1), { "package.json": text });
        yield* plugin(home, "good");
        yield* writeFile(`${plugins}/k-dir/package.json/x`, "");
        yield* makeDirWithMode(`${plugins}/l-closed`, 0o000);
        yield* Effect.addFinalizer(() =>
          Effect.orDie(makeDirWithMode(`${plugins}/l-closed`, 0o700)),
        );
        yield* link(`${home}/gone`, `${plugins}/m-gone`);
        expect(yield* rowsOf(home)).toStrictEqual(
          [
            ...Object.entries(unusable).map(([row, [, reason]]) => [row, off(reason)] as const),
            ["@me/good", on] as const,
            ["user/plugins/k-dir", off(expect.stringMatching(/^package\.json: .*k-dir/u))] as const,
            [
              "user/plugins/l-closed",
              off(expect.stringMatching(/^package\.json: PermissionDenied: .*l-closed/u)),
            ] as const,
            ["user/plugins/m-gone", off("it is a link to a folder that does not exist")] as const,
          ].toSorted(([a], [b]) => (a < b ? -1 : 1)),
        );
      }).pipe(Effect.scoped),
  );

  it.effect("are off together, and pico's own plugins on, when user/plugins is a file", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      yield* writeFile(`${home}/user/plugins`, "");
      expect(yield* rowsOf(home, { quiet: fixture("plugin-quiet") })).toStrictEqual([
        ["@acme/plugin-quiet", on],
        ["user/plugins", off(expect.stringContaining(`${home}/user/plugins`))],
      ]);
    }).pipe(Effect.scoped),
  );
});

describe("two plugins with one name", () => {
  it.effect(
    "are both off when they are folders with one package name, or a folder and a package installed in plugins/, each naming the other, unless pico.toml turns them off",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const same = { "package.json": manifest("@me/same") };
        yield* plugin(home, "a", same);
        yield* plugin(home, "b", same);
        yield* plugin(home, "both");
        yield* writeFile(`${home}/state/plugins.json`, '{"@me/both": "v1"}');
        expect(yield* rowsOf(home)).toStrictEqual([
          [
            "@me/both",
            off(
              `${home}/plugins/@me/both/v1 is not loaded: the package name @me/both is also in user/plugins/both`,
            ),
          ],
          [
            "@me/both",
            off(
              "user/plugins/both is not loaded: the package name @me/both is also in plugins/@me/both/v1",
            ),
          ],
          [
            "@me/same",
            off(
              "user/plugins/a is not loaded: the package name @me/same is also in user/plugins/b",
            ),
          ],
          [
            "@me/same",
            off(
              "user/plugins/b is not loaded: the package name @me/same is also in user/plugins/a",
            ),
          ],
        ]);
        yield* writeToml(home, '[plugins."@me/same"]\nenabled = false\n');
        expect((yield* rowsOf(home)).slice(2)).toStrictEqual([
          ["@me/same", chosenOff("disabled in pico.toml")],
          ["@me/same", chosenOff("disabled in pico.toml")],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leave pico's own on and the user's off, by package name whatever pico.toml says and by plugin name unless it turns pico's own off",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const own = { quiet: fixture("plugin-quiet") };
        yield* plugin(home, "taken", { "package.json": manifest("@acme/plugin-quiet") });
        yield* plugin(home, "named", { "index.ts": named("acme/quiet") });
        const packageTaken = off(
          "user/plugins/taken is not loaded: the package name @acme/plugin-quiet is already in use by pico's own plugin",
        );
        expect(yield* rowsOf(home, own)).toStrictEqual([
          ["@acme/plugin-quiet", on],
          ["@acme/plugin-quiet", packageTaken],
          [
            "@me/named",
            off(
              "the plugin name acme/quiet is already in use by pico's own plugin @acme/plugin-quiet",
            ),
          ],
        ]);
        yield* writeToml(home, '[plugins."@acme/plugin-quiet"]\nenabled = false\n');
        expect(yield* rowsOf(home, own)).toStrictEqual([
          ["@acme/plugin-quiet", chosenOff("disabled in pico.toml")],
          ["@acme/plugin-quiet", packageTaken],
          ["@me/named", on],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("are both off when two user plugins have one plugin name, and the rest start", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      for (const folder of ["a", "b"]) yield* plugin(home, folder, { "index.ts": named("me/one") });
      yield* plugin(home, "rest");
      expect(yield* rowsOf(home)).toStrictEqual([
        ["@me/a", off("another plugin is also named me/one")],
        ["@me/b", off("another plugin is also named me/one")],
        ["@me/rest", on],
      ]);
    }).pipe(Effect.scoped),
  );
});
