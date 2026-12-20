import * as BunPath from "@effect/platform-bun/BunPath";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Path from "effect/Path";
import * as Host from "@usepico/host";
import { Paths, Plugin } from "@usepico/kernel-api";
import {
  booted,
  counted,
  exists,
  makeDirWithMode,
  modeOf,
  plain,
  reportOf,
  tempHome,
  tomlFile,
} from "../test/host.ts";

const on = { _tag: "On" } as const;

describe("Host.layer", () => {
  it.effect(
    "boots every plugin from a home with no pico.toml, keeps each one's data under data/<package>, and writes no pico.toml, with each data dir readable only by its owner, tightening one that already exists",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        yield* makeDirWithMode(`${home}/data/left-pad.js_2`, 0o755);
        const report = yield* reportOf(home, [
          { ...plain, package: "left-pad.js_2" },
          counted().plugin,
        ]);
        expect(report).toStrictEqual({
          plugins: [
            { package: "@usepico/test-counted", name: "test/counted", status: on },
            { package: "left-pad.js_2", name: "test/plain", status: on },
          ],
          warnings: [],
        });
        expect(yield* modeOf(`${home}/data/@usepico/test-counted`)).toBe(0o700);
        expect(yield* modeOf(`${home}/data/left-pad.js_2`)).toBe(0o700);
        expect(yield* exists(tomlFile(home))).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect("dies when two plugins have the same package, before any setup", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      const plugin = counted();
      const exit = yield* Effect.exit(reportOf(home, [plugin.plugin, plugin.plugin]));
      expect(exit).toStrictEqual(Exit.die("two plugins have the package @usepico/test-counted"));
      expect(plugin.setups()).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.effect(
    'dies when a plugin\'s package is "../escaped", which is not a valid npm package name, before any setup or data dir',
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const plugin = counted();
        const exit = yield* Effect.exit(
          reportOf(home, [plugin.plugin, { ...plugin.plugin, package: "../escaped" }]),
        );
        expect(exit).toStrictEqual(Exit.die('"../escaped" is not a valid npm package name'));
        expect(plugin.setups()).toBe(0);
        expect(yield* exists(`${home}/data`)).toBe(false);
        expect(yield* exists(`${home}/escaped`)).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect("dies when home is a relative path, before any setup or data dir", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      const path = yield* Path.Path;
      const relative = path.relative(path.resolve("."), `${home}/relative-home`);
      const plugin = counted();
      const exit = yield* Effect.exit(reportOf(relative, [plugin.plugin]));
      expect(exit).toStrictEqual(Exit.die(`home "${relative}" is not an absolute path`));
      expect(plugin.setups()).toBe(0);
      expect(yield* exists(`${home}/relative-home`)).toBe(false);
    }).pipe(Effect.scoped, Effect.provide(BunPath.layer)),
  );

  it.effect(
    "hands each plugin its data dir, the user dir and the homedir it was given, and creates no user dir, with the data dir Host.dataDir names",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const homedir = yield* tempHome;
        let seen: ReadonlyArray<string> = [];
        const probe = Plugin.define(Plugin.api("test/probe", {}), {
          setup: () =>
            Effect.map(Effect.all([Paths.data, Paths.user, Paths.homedir]), (paths) => {
              seen = paths;
            }),
        });
        yield* booted(home, [{ package: "@acme/probe", definition: probe }], homedir);
        expect(seen).toStrictEqual([`${home}/data/@acme/probe`, `${home}/user`, homedir]);
        expect(Host.dataDir(home, "@acme/probe")).toBe(seen[0]);
        expect(yield* exists(`${home}/user`)).toBe(false);
      }).pipe(Effect.scoped),
  );
});
