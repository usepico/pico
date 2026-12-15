import * as BunPath from "@effect/platform-bun/BunPath";
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Host from "@pico/host";
import { Action, Actions, Hooks, KernelApi, Paths, Plugin } from "@pico/kernel-api";
import { LoopApi } from "@pico/plugin-loop/api";
import { TranscriptApi } from "@pico/plugin-transcript/api";
import {
  asUi,
  booted,
  counted,
  exists,
  fable,
  makeDirWithMode,
  modeOf,
  readToml,
  reportOf,
  S1,
  statuses,
  tempHome,
  tomlFile,
  writeToml,
} from "../test/host.ts";

const on = { _tag: "On" } as const;

const create = Actions.call(LoopApi.actions.create, { id: S1, cwd: "/tmp/w", model: fable });
const list = Actions.call(TranscriptApi.actions.list, {});

const allPaths = Effect.all([Paths.data, Paths.user, Paths.homedir]);

const ProbeApi = Plugin.api("test/probe", {
  actions: {
    paths: Action.query({
      description: "Read this plugin's Paths.",
      output: Schema.Array(Schema.String),
    }),
  },
});

// test/probe reads its Paths at setup and in its action; test/caller calls that action once
// every plugin is up.
const probed = (home: string, homedir: string) =>
  Effect.gen(function* () {
    const atSetup = yield* Deferred.make<ReadonlyArray<string>>();
    const inHandler = yield* Deferred.make<ReadonlyArray<string>, unknown>();
    const probe = Plugin.define(ProbeApi, {
      setup: () =>
        Effect.gen(function* () {
          yield* Deferred.succeed(atSetup, yield* allPaths);
          return { paths: { run: () => allPaths } };
        }),
    });
    const caller = Plugin.define(Plugin.api("test/caller", {}), {
      requires: [ProbeApi, KernelApi],
      setup: () =>
        Hooks.on(KernelApi.hooks.started, () =>
          Effect.asVoid(
            Effect.exit(Actions.call(ProbeApi.actions.paths, {})).pipe(
              Effect.flatMap((exit) => Deferred.done(inHandler, exit)),
            ),
          ),
        ),
    });
    const context = yield* booted(
      home,
      [
        { package: "@acme/probe", definition: probe },
        { package: "@acme/caller", definition: caller },
      ],
      homedir,
    );
    return {
      report: Context.get(context, Host.Report),
      atSetup: yield* Deferred.await(atSetup),
      inHandler: yield* Deferred.await(inHandler),
    };
  });

describe("Host.layer", () => {
  it.effect(
    "boots every plugin from a home with no pico.toml, keeps each one's data under data/<package>, and writes no pico.toml",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const { report, result } = yield* asUi(
          home,
          Effect.all({ created: create, sessions: list }),
        );
        expect(report).toStrictEqual({
          plugins: [
            { package: "@pico/plugin-loop", name: "pico/loop", status: on },
            { package: "@pico/plugin-models", name: "pico/models", status: on },
            { package: "@pico/plugin-tools", name: "pico/tools", status: on },
            { package: "@pico/plugin-transcript", name: "pico/transcript", status: on },
            { package: "@pico/test-ui", name: "test/ui", status: on },
          ],
          warnings: [],
        });
        expect(result).toStrictEqual({
          created: { _tag: "Created" },
          sessions: [{ id: S1, cwd: "/tmp/w" }],
        });
        expect(yield* exists(`${home}/data/@pico/plugin-transcript/transcript.db`)).toBe(true);
        expect(yield* exists(tomlFile(home))).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect("finds a session created before a restart on the same home", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      yield* asUi(home, create);
      const { result } = yield* asUi(home, list);
      expect(result).toStrictEqual([{ id: S1, cwd: "/tmp/w" }]);
    }).pipe(Effect.scoped),
  );

  it.effect("dies when two plugins have the same package, before any setup", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      const plugin = counted();
      const exit = yield* Effect.exit(reportOf(home, [plugin.plugin, plugin.plugin]));
      expect(exit).toStrictEqual(Exit.die("two plugins have the package @pico/test-counted"));
      expect(plugin.setups()).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.effect.each(["../escaped", "..", "a/b/c", "", "Upper", "_private", ".hidden", "@scope/.x"])(
    "dies when a plugin's package is %j, which is not a valid npm package name, before any setup or data dir",
    (name) =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const plugin = counted();
        const exit = yield* Effect.exit(
          reportOf(home, [plugin.plugin, { ...plugin.plugin, package: name }]),
        );
        expect(exit).toStrictEqual(Exit.die(`"${name}" is not a valid npm package name`));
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

  it.effect("boots a plugin whose package is an unscoped npm name", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      const plugin = counted();
      const report = yield* reportOf(home, [{ ...plugin.plugin, package: "left-pad.js_2" }]);
      expect(statuses(report)).toStrictEqual({ "left-pad.js_2": on });
      expect(yield* exists(`${home}/data/left-pad.js_2`)).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps each plugin's data dir readable only by its owner, tightening one that already exists",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        yield* makeDirWithMode(`${home}/data/@pico/plugin-tools`, 0o755);
        yield* reportOf(home);
        expect(yield* modeOf(`${home}/data/@pico/plugin-transcript`)).toBe(0o700);
        expect(yield* modeOf(`${home}/data/@pico/plugin-tools`)).toBe(0o700);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "hands each plugin its data dir, the user dir and the homedir it was given, and creates no user dir",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const homedir = yield* tempHome;
        const { report, atSetup, inHandler } = yield* probed(home, homedir);
        expect(statuses(report)).toStrictEqual({ "@acme/caller": on, "@acme/probe": on });
        const expected = [`${home}/data/@acme/probe`, `${home}/user`, homedir];
        expect(atSetup).toStrictEqual(expected);
        expect(inHandler).toStrictEqual(expected);
        expect(yield* exists(`${home}/user`)).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect("leaves pico.toml byte for byte as it was", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      const text =
        '# mine\n[plugins."@pico/plugin-models"]\nauthFile   =   "/x/agent.db"  # here\n\n[plugins."@acme/nothing"]\n';
      yield* writeToml(home, text);
      yield* asUi(home, list);
      expect(new TextDecoder().decode(yield* readToml(home))).toBe(text);
    }).pipe(Effect.scoped),
  );
});
