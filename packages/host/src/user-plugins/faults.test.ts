import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Host from "@usepico/host";
import {
  booted,
  exists,
  fixture,
  off,
  on,
  readFile,
  statuses,
  tempHome,
  writeFile,
} from "../../test/host.ts";
import { manifest, plugin } from "../../test/user-plugins.ts";

const jsonOf = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

const recordFile = (home: string) => `${home}/state/plugin-faults.json`;

const record = (launcher: string, loading: unknown, off: unknown = []) =>
  JSON.stringify({ launcher, loading, off });

const earlier = (home: string, text: string) => writeFile(recordFile(home), text);

// A plugin that writes the record as it finds it when its module loads and again in its setup.
const probe = (home: string, name: string) =>
  `import quiet from "${fixture("plugin-quiet")}/src/index.ts";
import { readFileSync, writeFileSync } from "node:fs";
const seen = (when: string) => writeFileSync("${home}/seen-${name}-" + when, readFileSync("${recordFile(home)}", "utf8"));
seen("module");
export default { ...quiet, api: { ...quiet.api, name: "me/${name}" }, setup: (settings: never) => { seen("setup"); return quiet.setup(settings); } };
`;

const start = (home: string, launcher: string | undefined) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    const context = yield* Scope.provide(booted(home, [], { launcher }), scope);
    return { report: Context.get(context, Host.Report), scope };
  });

describe("the plugins of an earlier daemon of the same launcher", () => {
  it.effect(
    "that ended while one user plugin loaded: that plugin is off with the reason and none of its code runs, and the others start",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        yield* plugin(home, "good");
        yield* plugin(home, "bad");
        yield* earlier(home, record("77", { package: "@me/bad", phase: "module" }));
        const { report, scope } = yield* start(home, "77");
        expect(statuses(report)).toStrictEqual({
          "@me/bad": off(
            "pico ended while it was loading its module, a kill from outside looks the same; run pico restart to try it again",
          ),
          "@me/good": on,
        });
        expect(yield* exists(`${home}/user/plugins/bad/imported`)).toBe(false);
        expect(yield* exists(`${home}/user/plugins/good/imported`)).toBe(true);
        yield* Scope.close(scope, Exit.fail("the daemon failed"));
        expect(jsonOf(yield* readFile(recordFile(home)))).toStrictEqual({
          launcher: "77",
          loading: null,
          off: [{ package: "@me/bad", reason: expect.stringContaining("while it was loading") }],
        });
      }).pipe(Effect.scoped),
  );

  it.effect("that ended while a setup ran says so, and a plugin turned off earlier stays off", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      yield* plugin(home, "a");
      yield* plugin(home, "b");
      yield* earlier(
        home,
        record("77", { package: "@me/a", phase: "setup" }, [
          { package: "@me/b", reason: "it threw earlier" },
        ]),
      );
      const { report } = yield* start(home, "77");
      expect(statuses(report)).toStrictEqual({
        "@me/a": off(
          "pico ended while it was starting it, a kill from outside looks the same; run pico restart to try it again",
        ),
        "@me/b": off("it threw earlier"),
      });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "that another launcher started, or none, hold nothing: every plugin loads, as after a start the user asked for",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        yield* plugin(home, "bad");
        for (const launcher of ["78", undefined]) {
          yield* earlier(home, record("77", { package: "@me/bad", phase: "module" }));
          const { report } = yield* start(home, launcher);
          expect(statuses(report)).toStrictEqual({ "@me/bad": on });
        }
      }).pipe(Effect.scoped),
  );

  it.effect(
    "that left a record pico cannot read: pico starts with every plugin on, and says so",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        yield* plugin(home, "good");
        for (const text of ["", '{"launcher":', '{"version":2}']) {
          yield* earlier(home, text);
          const { report } = yield* start(home, "77");
          expect(statuses(report)).toStrictEqual({ "@me/good": on });
        }
      }).pipe(Effect.scoped),
  );
});

describe("the record of a daemon", () => {
  it.effect(
    "names the plugin whose module is loading before its code runs, and the plugin whose setup runs, one plugin at a time, and names none once every setup has ended",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        for (const name of ["one", "two"])
          yield* plugin(home, name, {
            "package.json": manifest(`@me/${name}`),
            "index.ts": probe(home, name),
          });
        const { report, scope } = yield* start(home, "77");
        expect(statuses(report)).toStrictEqual({ "@me/one": on, "@me/two": on });
        for (const name of ["one", "two"])
          for (const phase of ["module", "setup"])
            expect(jsonOf(yield* readFile(`${home}/seen-${name}-${phase}`))).toStrictEqual({
              launcher: "77",
              loading: { package: `@me/${name}`, phase },
              off: [],
            });
        expect(jsonOf(yield* readFile(recordFile(home)))).toStrictEqual({
          launcher: "77",
          loading: null,
          off: [],
        });
        yield* Scope.close(scope, Exit.void);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is removed when the daemon ends by itself, as on a stop or a restart, and none is written without a launcher",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        yield* plugin(home, "good");
        const { scope } = yield* start(home, "77");
        expect(yield* exists(recordFile(home))).toBe(true);
        yield* Scope.close(scope, Exit.void);
        expect(yield* exists(recordFile(home))).toBe(false);
        const { scope: alone } = yield* start(home, undefined);
        expect(yield* exists(recordFile(home))).toBe(false);
        yield* Scope.close(alone, Exit.void);
      }).pipe(Effect.scoped),
  );
});
