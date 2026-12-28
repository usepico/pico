import { describe, expect, it } from "@effect/vitest";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import {
  checkedOf,
  exists,
  readFile,
  reportOf,
  tempHome,
  writeFile,
  tomlFile,
  writeToml,
} from "../test/host.ts";
import { manifest, named, plugin } from "../test/user-plugins.ts";

const halves = { ".": "./index.ts", "./ui": "./ui.ts" };

const wrong = 'const n: number = "5";\nexport const same = n;\n';

const withPage = (folder: string, ui = "export default 1;\n") =>
  ({ "package.json": manifest(`@me/${folder}`, halves), "ui.ts": ui }) as const;

const entriesOf = (dir: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readDirectory(dir)).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orElseSucceed(() => [] as ReadonlyArray<string>),
  );

describe("checking the user's plugins", () => {
  it.effect(
    "names the plugins a start turns off with the reason the start gives, and only them, runs none of their code and writes nothing the start reads",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        yield* writeFile(`${home}/cache/type-check/0.json`, "a start's");
        yield* plugin(home, "main", { "index.ts": wrong });
        yield* plugin(
          home,
          "torn",
          withPage("torn", '// @ts-ignore\nimport "./gone.ts";\nexport default 1;\n'),
        );
        yield* plugin(home, "clock", withPage("clock"));
        const checked = yield* checkedOf(home);
        expect(yield* exists(`${home}/user/plugins/clock/imported`)).toBe(false);
        expect(yield* exists(`${home}/page`)).toBe(false);
        expect(yield* exists(`${home}/state`)).toBe(false);
        expect(yield* exists(`${home}/user/plugins/tsconfig.json`)).toBe(false);
        expect(yield* readFile(`${home}/cache/type-check/0.json`)).toBe("a start's");
        expect(yield* entriesOf(`${home}/cache/check`)).toEqual([]);

        const started = yield* reportOf(home, []);
        const rows = started.plugins.flatMap((row) =>
          row.status._tag === "Off" && row.status.problem
            ? [{ package: row.package, reason: row.status.reason }]
            : [],
        );
        expect(checked.off).toEqual(rows);
        expect(checked.off.map((row) => row.package)).toEqual(["@me/main", "@me/torn"]);
        expect(checked).toMatchObject({ typed: 1, paged: 1 });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "counts the plugins that pass, those with a page half apart, and skips one pico.toml turns off, as it skips a home with no plugins",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        expect(yield* checkedOf(home)).toEqual({ typed: 0, paged: 0, off: [] });
        expect(yield* exists(`${home}/cache`)).toBe(false);
        yield* plugin(home, "headless");
        yield* plugin(home, "clock", withPage("clock"));
        yield* plugin(home, "asleep", withPage("asleep", wrong));
        yield* writeToml(home, '[plugins."@me/asleep"]\nenabled = false\n');
        expect(yield* checkedOf(home)).toEqual({ typed: 2, paged: 1, off: [] });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails with the BadConfig a start fails with when an installed plugin has a bad enabled, and ignores one that is not installed",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        yield* plugin(home, "clock");
        yield* writeToml(home, '[plugins."@me/gone"]\nenabled = "true"\n');
        expect(yield* checkedOf(home)).toEqual({ typed: 1, paged: 0, off: [] });
        yield* writeToml(home, '[plugins."@me/clock"]\nenabled = "true"\n');
        const error = yield* Effect.flip(checkedOf(home));
        expect(error).toMatchObject({
          _tag: "BadConfig",
          file: tomlFile(home),
          message: '[plugins."@me/clock"]: enabled: invalid type: "true", expected a boolean',
        });
        yield* writeToml(home, '[plugins."@acme/builtin"]\nenabled = 1\n');
        expect(yield* Effect.flip(checkedOf(home, { builtin: ["@acme/builtin"] }))).toMatchObject({
          _tag: "BadConfig",
          message: '[plugins."@acme/builtin"]: enabled: invalid type: 1, expected a boolean',
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "removes the files of a check whose process is gone and keeps those of one that still runs",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        yield* plugin(home, "clock");
        const gone = Bun.spawnSync(["true"]).pid;
        yield* writeFile(`${home}/cache/check/${gone}/page`, "");
        yield* writeFile(`${home}/cache/check/${process.ppid}/page`, "");
        yield* writeFile(`${home}/cache/check/notes`, "");
        yield* checkedOf(home);
        expect(yield* entriesOf(`${home}/cache/check`)).toEqual([String(process.ppid)]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "removes the files of a check whose process is gone also when no plugin is left to check",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const gone = Bun.spawnSync(["true"]).pid;
        yield* writeFile(`${home}/cache/check/${gone}/page`, "");
        expect(yield* checkedOf(home)).toEqual({ typed: 0, paged: 0, off: [] });
        expect(yield* entriesOf(`${home}/cache/check`)).toEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "builds the page only for a user's plugin that has a page half, and fails when pico's own part of it does not build",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        yield* plugin(home, "headless");
        const torn = `${home}/own/torn`;
        yield* writeFile(`${torn}/package.json`, manifest("@usepico/torn", halves));
        yield* writeFile(`${torn}/index.ts`, named("pico/torn"));
        yield* writeFile(`${torn}/ui.ts`, 'import "./gone.ts";\n');
        expect(yield* checkedOf(home, { own: { torn } })).toMatchObject({ typed: 1, off: [] });
        yield* plugin(home, "clock", withPage("clock"));
        const error = yield* Effect.flip(checkedOf(home, { own: { torn } }));
        expect(error).toMatchObject({ _tag: "PageFailed" });
        expect(error.message).toContain('Could not resolve: "./gone.ts"');
      }).pipe(Effect.scoped),
  );
});
