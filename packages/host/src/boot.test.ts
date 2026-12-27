import * as BunPath from "@effect/platform-bun/BunPath";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Host from "@usepico/host";
import { Action, Actions, Hooks, KernelApi, Paths, Plugin } from "@usepico/kernel-api";
import {
  booted,
  counted,
  exists,
  makeDirWithMode,
  modeOf,
  on,
  plain,
  readFile,
  reportOf,
  tempHome,
  tomlFile,
  writeFile,
} from "../test/host.ts";

const ProbeApi = Plugin.api("test/probe", {
  actions: {
    paths: Action.define({
      description: "Read this plugin's Paths.",
      output: Schema.Array(Schema.String),
    }),
  },
});

describe("Host.layer", () => {
  it.effect(
    "hands the problems of a refused start to refuseStart before the plugins are cleaned up, also when the plugin named @usepico/daemon is turned off in pico.toml",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        yield* writeFile(tomlFile(home), '[plugins."@usepico/daemon"]\nenabled = false\n');
        const events: Array<string> = [];
        const refuser = Plugin.define(Plugin.api("test/refuser", {}), {
          setup: () =>
            Effect.gen(function* () {
              yield* Effect.addFinalizer(() => Effect.sync(() => events.push("closed")));
              yield* Hooks.on(
                KernelApi.hooks["start-check"],
                ({ problems }) =>
                  Effect.succeed({
                    problems: [...problems, { plugins: [], message: "refuser is wrong" }],
                  }),
                { stage: "final" },
              );
            }),
        });
        const exit = yield* Effect.exit(
          booted(home, [{ package: "@acme/refuser", definition: refuser }], {
            refuseStart: (problems) =>
              Effect.sync(() => events.push(...problems.map(({ message }) => message))),
          }),
        );
        expect(Exit.isFailure(exit)).toBe(true);
        expect(events).toStrictEqual(["refuser is wrong", "closed"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "boots every plugin from a home with no pico.toml, keeps each one's data under data/<package>, and writes no pico.toml, with each data dir readable only by its owner, tightening one that already exists and keeping what it holds",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        yield* makeDirWithMode(`${home}/data/left-pad.js_2`, 0o755);
        yield* writeFile(`${home}/data/left-pad.js_2/kept`, "kept");
        const report = yield* reportOf(home, [
          { ...plain, package: "left-pad.js_2" },
          counted().plugin,
        ]);
        expect(report).toMatchObject({
          plugins: [
            { package: "@usepico/test-counted", name: "test/counted", status: on },
            { package: "left-pad.js_2", name: "test/plain", status: on },
          ],
          warnings: [],
        });
        expect(yield* modeOf(`${home}/data/@usepico/test-counted`)).toBe(0o700);
        expect(yield* modeOf(`${home}/data/left-pad.js_2`)).toBe(0o700);
        expect(yield* readFile(`${home}/data/left-pad.js_2/kept`)).toBe("kept");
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
    "hands each plugin its data dir, the user dir and the homedir it was given, and creates no user dir, with the data dir Host.dataDir names, the same at setup and in its action handlers",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const homedir = yield* tempHome;
        const allPaths = Effect.all([Paths.data, Paths.user, Paths.homedir]);
        let atSetup: ReadonlyArray<string> = [];
        let inHandler: ReadonlyArray<string> = [];
        const probe = Plugin.define(ProbeApi, {
          setup: () =>
            Effect.map(allPaths, (paths) => {
              atSetup = paths;
              return { paths: { run: () => allPaths } };
            }),
        });
        const caller = Plugin.define(Plugin.api("test/caller", {}), {
          requires: [ProbeApi, KernelApi],
          setup: () =>
            Hooks.on(
              KernelApi.hooks.started,
              () =>
                Effect.map(Actions.call(ProbeApi.actions.paths, {}), (paths) => {
                  inHandler = paths;
                }),
              { stage: "extend" },
            ),
        });
        yield* booted(
          home,
          [
            { package: "@acme/probe", definition: probe },
            { package: "@acme/caller", definition: caller },
          ],
          { homedir },
        );
        const expected = [`${home}/data/@acme/probe`, `${home}/user`, homedir];
        expect(atSetup).toStrictEqual(expected);
        expect(inHandler).toStrictEqual(expected);
        expect(Host.dataDir(home, "@acme/probe")).toBe(expected[0]);
        expect(yield* exists(`${home}/user`)).toBe(false);
      }).pipe(Effect.scoped),
  );
});
