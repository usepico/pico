import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  chosenOff,
  fixture,
  off,
  on,
  reportOf,
  tempHome,
  writeFile,
  writeToml,
} from "../test/host.ts";
import { named, plugin } from "../test/user-plugins.ts";

const quiet = { quiet: fixture("plugin-quiet") };

describe("pico's own plugins", () => {
  it.effect(
    "load from the source that the . export of each package in the release's plugins/ names, and one that throws while it loads is off with its reason",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const report = yield* reportOf(home, [], { ...quiet, boom: fixture("plugin-boom") });
        expect(report).toMatchObject({
          plugins: [
            {
              package: "@acme/plugin-boom",
              name: undefined,
              status: off("its module failed to load: boom"),
            },
            { package: "@acme/plugin-quiet", name: "acme/quiet", status: on },
          ],
          warnings: [],
        });
      }).pipe(Effect.scoped),
  );

  it.effect("leave out a directory of plugins/ without a package.json", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      const leftover = yield* tempHome;
      const report = yield* reportOf(home, [], { ...quiet, leftover });
      expect(report.plugins.map((row) => row.package)).toEqual(["@acme/plugin-quiet"]);
    }).pipe(Effect.scoped),
  );

  it.effect("leave out a plain file in plugins/, such as the .DS_Store Finder writes", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      yield* writeFile(`${home}/finder`, "");
      const report = yield* reportOf(home, [], { ...quiet, ".DS_Store": `${home}/finder` });
      expect(report.plugins.map((row) => row.package)).toEqual(["@acme/plugin-quiet"]);
    }).pipe(Effect.scoped),
  );

  it.effect("are not imported when pico.toml turns them off", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      yield* writeToml(home, '[plugins."@acme/plugin-boom"]\nenabled = false\n');
      const report = yield* reportOf(home, [], { boom: fixture("plugin-boom") });
      expect(report.plugins).toStrictEqual([
        {
          package: "@acme/plugin-boom",
          name: undefined,
          status: chosenOff("disabled in pico.toml"),
        },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    {
      own: "on",
      toml: "",
      defaultEnabled: true,
      ownRow: { name: "acme/quiet", status: on },
      row: {
        name: undefined,
        status: off(
          "the plugin name acme/quiet is already in use by pico's own plugin @acme/plugin-quiet",
        ),
      },
    },
    {
      own: "off by default",
      toml: "",
      defaultEnabled: false,
      ownRow: { name: "acme/quiet", status: chosenOff("off by default") },
      row: {
        name: undefined,
        status: off(
          "the plugin name acme/quiet is already in use by pico's own plugin @acme/plugin-quiet",
        ),
      },
    },
    {
      own: "off in pico.toml",
      toml: '[plugins."@acme/plugin-quiet"]\nenabled = false\n',
      defaultEnabled: true,
      ownRow: { name: undefined, status: chosenOff("disabled in pico.toml") },
      row: { name: "acme/quiet", status: on },
    },
  ])(
    "keep their plugin name unless pico.toml turns them off: a user's plugin of that name loads only then, here with pico's own $own",
    ({ toml, defaultEnabled, ownRow, row }) =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const own = `${home}/release/quiet`;
        yield* writeFile(
          `${own}/package.json`,
          '{"name": "@acme/plugin-quiet", "exports": {".": "index.ts"}}',
        );
        yield* writeFile(
          `${own}/index.ts`,
          `import quiet from "${quiet.quiet}/src/index.ts";\nexport default { ...quiet, defaultEnabled: ${defaultEnabled} };\n`,
        );
        yield* writeToml(home, toml);
        yield* plugin(home, "replacement", { "index.ts": named("acme/quiet") });
        const report = yield* reportOf(home, [], { quiet: own });
        expect(report.plugins).toStrictEqual([
          { package: "@acme/plugin-quiet", ...ownRow },
          { package: "@me/replacement", ...row },
        ]);
      }).pipe(Effect.scoped),
  );
});
