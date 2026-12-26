import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  chosenOff,
  exists,
  off,
  on,
  readFile,
  reportOf,
  tempHome,
  writeFile,
  writeToml,
} from "../test/host.ts";
import { manifest, named, plugin } from "../test/user-plugins.ts";

const halves = { ".": "./index.ts", "./ui": "./ui.ts" };

const own = (name: string, ...needs: ReadonlyArray<string>) =>
  named(name).replace(
    "...quiet,",
    `...quiet, requires: ${JSON.stringify(needs.map((need) => ({ name: need })))},`,
  );

const inPage = (home: string, id: string) =>
  Effect.map(readFile(`${home}/page/${id}/desktop/index.html`), (html) =>
    (JSON.parse(html) as { plugins: ReadonlyArray<{ package: string }> }).plugins.map(
      ({ package: pkg }) => pkg,
    ),
  );

const fixtureOf = (root: string, name: string, index: string, ui = "export default 1;\n") =>
  Effect.gen(function* () {
    const dir = `${root}/own/${name}`;
    yield* writeFile(`${dir}/package.json`, manifest(`@usepico/${name}`, halves));
    yield* writeFile(`${dir}/index.ts`, index);
    yield* writeFile(`${dir}/ui.ts`, ui);
    return dir;
  });

describe("the page a start builds", () => {
  it.effect(
    "holds the page half of each plugin that may run, pico's own and the user's, and of none that pico.toml turns off",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        yield* plugin(home, "clock", {
          "package.json": manifest("@me/clock", halves),
          "ui.ts": "export default 1;\n",
        });
        yield* plugin(home, "quiet", {
          "package.json": manifest("@me/quiet", halves),
          "ui.ts": "export default 2;\n",
        });
        yield* plugin(home, "headless");
        const pico = {
          tree: yield* fixtureOf(home, "tree", own("pico/tree")),
          menu: yield* fixtureOf(home, "menu", own("pico/menu")),
        };
        yield* writeToml(
          home,
          '[plugins."@me/quiet"]\nenabled = false\n[plugins."@usepico/menu"]\nenabled = false\n',
        );
        const { page } = yield* reportOf(home, [], pico);
        expect(yield* inPage(home, page)).toStrictEqual(["@usepico/tree", "@me/clock"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves out a user's plugin whose page half does not build: it is off with the reason, none of its code runs, and the others start",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        yield* plugin(home, "clock", {
          "package.json": manifest("@me/clock", halves),
          "ui.ts": "export default 1;\n",
        });
        yield* plugin(home, "torn", {
          "package.json": manifest("@me/torn", halves),
          "ui.ts": '// @ts-ignore\nimport "./gone.ts";\nexport default 1;\n',
        });
        const { page, plugins } = yield* reportOf(home, []);
        expect(plugins.map((row) => [row.package, row.status])).toStrictEqual([
          ["@me/clock", on],
          ["@me/torn", off('ui.ts:2:8: Could not resolve: "./gone.ts"')],
        ]);
        expect(yield* inPage(home, page)).toStrictEqual(["@me/clock"]);
        expect(yield* exists(`${home}/user/plugins/clock/imported`)).toBe(true);
        expect(yield* exists(`${home}/user/plugins/torn/imported`)).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect("fails the start when pico's own part of it does not build", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      yield* plugin(home, "clock");
      const torn = yield* fixtureOf(home, "torn", own("pico/torn"), 'import "./gone.ts";\n');
      const error = yield* Effect.flip(reportOf(home, [], { torn }));
      expect(error._tag).toBe("PageFailed");
      expect(error.message).toContain('Could not resolve: "./gone.ts"');
      expect(yield* exists(`${home}/user/plugins/clock/imported`)).toBe(false);
    }).pipe(Effect.scoped),
  );
});

describe("a plugin that requires one the user turned off", () => {
  it.effect(
    "is off by that choice when it is pico's own, and off for a problem when it is the user's or when another of its needs has one",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const pico = {
          base: yield* fixtureOf(home, "base", own("pico/base")),
          near: yield* fixtureOf(home, "near", own("pico/near", "pico/base")),
          far: yield* fixtureOf(home, "far", own("pico/far", "pico/near")),
          boom: yield* fixtureOf(home, "boom", 'throw new Error("boom");\n'),
          both: yield* fixtureOf(home, "both", own("pico/both", "pico/base", "pico/boom")),
        };
        yield* plugin(home, "mine", { "index.ts": own("me/mine", "pico/base") });
        yield* writeToml(home, '[plugins."@usepico/base"]\nenabled = false\n');
        const { plugins } = yield* reportOf(home, [], pico);
        expect(plugins.map((row) => [row.package, row.status])).toStrictEqual([
          ["@me/mine", off("it requires pico/base, which is not on")],
          ["@usepico/base", chosenOff("disabled in pico.toml")],
          ["@usepico/boom", off("its module failed to load: boom")],
          ["@usepico/both", off("it requires pico/base and pico/boom, which are not on")],
          ["@usepico/far", chosenOff("it requires pico/near, which is not on")],
          ["@usepico/near", chosenOff("it requires pico/base, which is not on")],
        ]);
      }).pipe(Effect.scoped),
  );
});
