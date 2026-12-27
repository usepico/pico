import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Host from "@usepico/host";
import { Hooks, KernelApi, Plugin } from "@usepico/kernel-api";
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
import { link, manifest, named, plugin } from "../../test/user-plugins.ts";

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

const start = (
  home: string,
  launcher: string | undefined,
  plugins: ReadonlyArray<Host.HostPlugin> = [],
  onRelease?: (release: string) => void,
) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    yield* Effect.addFinalizer((exit) => Scope.close(scope, exit));
    const context = yield* Scope.provide(booted(home, plugins, { launcher, onRelease }), scope);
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
            "pico was killed or got stuck while this plugin's module was loading; if the plugin did that, fix it, then run pico restart",
          ),
          "@me/good": on,
        });
        expect(yield* exists(`${home}/user/plugins/bad/imported`)).toBe(false);
        expect(yield* exists(`${home}/user/plugins/good/imported`)).toBe(true);
        yield* Scope.close(scope, Exit.fail("the daemon failed"));
        expect(jsonOf(yield* readFile(recordFile(home)))).toStrictEqual({
          launcher: "77",
          loading: null,
          off: [
            {
              package: "@me/bad",
              reason: expect.stringContaining("while this plugin's module was loading"),
            },
          ],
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
          "pico was killed or got stuck while this plugin's setup ran; if the plugin did that, fix it, then run pico restart",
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

const Written = Schema.fromJsonString(
  Schema.Struct({
    loading: Schema.NullOr(Schema.Struct({ package: Schema.String, phase: Schema.String })),
    off: Schema.Array(Schema.Struct({ package: Schema.String, reason: Schema.String })),
  }),
);

const written = (home: string) =>
  Effect.map(readFile(recordFile(home)), Schema.decodeUnknownSync(Written));

// Opens a gate that the plugins named here wait on, and opens whatever is still shut at the end.
const gates = (...names: ReadonlyArray<string>) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const opens = new Map<string, () => void>();
      const promises = Object.fromEntries(
        names.map((name) => [
          name,
          new Promise<void>((resolve) => {
            opens.set(name, resolve);
          }),
        ]),
      );
      Reflect.set(globalThis, "gates", promises);
      return (name: string) => opens.get(name)?.();
    }),
    (open) =>
      Effect.sync(() => {
        for (const name of names) open(name);
        Reflect.deleteProperty(globalThis, "gates");
      }),
  );

const gatedModule = (name: string) => ({
  "package.json": manifest(`@me/${name}`),
  "index.ts": `import quiet from "${fixture("plugin-quiet")}/src/index.ts";
await Reflect.get(globalThis, "gates").${name};
export default { ...quiet, api: { ...quiet.api, name: "me/${name}" } };
`,
});

const gatedSetup = (name: string, uninterruptible = false) => ({
  "package.json": manifest(`@me/${name}`),
  "index.ts": `import quiet from "${fixture("plugin-quiet")}/src/index.ts";
import { gatedSetup } from "${fixture("plugin-gated")}/src/index.ts";
export default { ...quiet, api: { ...quiet.api, name: "me/${name}" }, setup: gatedSetup("${name}", ${uninterruptible}) };
`,
});

const loadingOf = (home: string, pkg: string, phase: string) =>
  Effect.gen(function* () {
    for (;;) {
      const now = yield* Effect.orElseSucceed(written(home), () => undefined);
      if (now?.loading?.package === pkg && now.loading.phase === phase) return;
      yield* Effect.sleep("20 millis");
    }
  }).pipe(Effect.timeout("10 seconds"));

const startedInBackground = (
  home: string,
  plugins: ReadonlyArray<Host.HostPlugin> = [],
  onRelease?: (release: string) => void,
) => Effect.forkScoped(start(home, "77", plugins, onRelease));

// What process.exit does to the exit listeners, without ending the test process.
// Bun keeps an exit code that is set back to undefined, so the code is 0 before and after.
const exitedWith = (code: number) => {
  process.exitCode = 0;
  process.emit("exit", code);
  const after = process.exitCode;
  process.exitCode = 0;
  return after;
};

// Takes the other listeners of an event off while a test runs, as vitest's would keep pico from
// acting as it does in a daemon.
const alone = (event: "uncaughtException" | "unhandledRejection") =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const others = process.listeners(event);
      process.removeAllListeners(event);
      return others;
    }),
    (others) =>
      Effect.sync(() => {
        process.removeAllListeners(event);
        for (const other of others) process.on(event, other);
      }),
  );

const thrownAt = (message: string, frames: ReadonlyArray<string>) =>
  Object.assign(new Error(message), { stack: [`Error: ${message}`, ...frames].join("\n") });

const threw = (error: unknown) =>
  process.emit("uncaughtExceptionMonitor", error as Error, "uncaughtException");

describe("an exit while a plugin loads", () => {
  for (const phase of ["module", "setup"] as const)
    for (const code of [0, 1, 64])
      it.live(
        `with code ${code} in its ${phase} and nothing in the stack that names a plugin is that plugin's: it is off, named, and the daemon asks to start again`,
        () =>
          Effect.gen(function* () {
            const home = yield* tempHome;
            const open = yield* gates("slow");
            yield* plugin(
              home,
              "slow",
              phase === "module" ? gatedModule("slow") : gatedSetup("slow"),
            );
            yield* plugin(home, "good");
            const fiber = yield* startedInBackground(home);
            yield* loadingOf(home, "@me/slow", phase);
            expect(exitedWith(code)).toBe(3);
            expect((yield* written(home)).off).toStrictEqual([
              {
                package: "@me/slow",
                reason: `process.exit(${code}) was called while ${phase === "module" ? "its module was loading" : "its setup ran"}, and nothing in its stack says by what; if the plugin did, fix it, then run pico restart`,
              },
            ]);
            open("slow");
            yield* Fiber.join(fiber);
          }).pipe(Effect.scoped),
        30_000,
      );

  it.live(
    "whose stack shows the plugin's own frame names that frame as well",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        yield* plugin(home, "loud", {
          "package.json": manifest("@me/loud"),
          "index.ts": `import quiet from "${fixture("plugin-quiet")}/src/index.ts";
export default { ...quiet, api: { ...quiet.api, name: "me/loud" }, setup: (s: never) => { process.emit("exit", 0); return quiet.setup(s); } };
`,
        });
        process.exitCode = 0;
        yield* start(home, "77");
        const code = process.exitCode;
        process.exitCode = 0;
        expect(code).toBe(3);
        expect((yield* written(home)).off).toStrictEqual([
          {
            package: "@me/loud",
            reason: expect.stringMatching(
              /^its code called process\.exit\(0\) while its setup ran, at loud\/index\.ts:\d+; fix it, then run pico restart$/u,
            ),
          },
        ]);
      }).pipe(Effect.scoped),
    30_000,
  );
});

describe("the plugin named as loading", () => {
  for (const kind of ["orphan", "good"] as const)
    it.live(
      `is none once its own module and setup have ended, whatever a started handler does later, for a plugin that ${kind === "orphan" ? "never sets up" : "sets up"}`,
      () =>
        Effect.gen(function* () {
          const home = yield* tempHome;
          if (kind === "good") yield* plugin(home, "good");
          else
            yield* plugin(home, "orphan", {
              "package.json": manifest("@me/orphan"),
              "index.ts": `import quiet from "${fixture("plugin-quiet")}/src/index.ts";
export default { ...quiet, api: { ...quiet.api, name: "me/orphan" }, requires: [{ name: "me/nothing" }] };
`,
            });
          let atStarted: typeof Written.Type | undefined;
          const killer = Plugin.define(Plugin.api("test/killer", {}), {
            requires: [KernelApi],
            setup: () =>
              Hooks.on(
                KernelApi.hooks.started,
                () =>
                  Effect.gen(function* () {
                    atStarted = yield* written(home);
                    exitedWith(0);
                  }),
                { stage: "extend" },
              ),
          });
          process.exitCode = 0;
          yield* start(home, "77", [{ package: "@acme/killer", definition: killer }]);
          expect(process.exitCode).toBe(0);
          expect(atStarted).toStrictEqual({ loading: null, off: [] });
          expect(yield* written(home)).toStrictEqual({ loading: null, off: [] });
        }).pipe(Effect.scoped),
      30_000,
    );

  it.live(
    "stays the plugin that is loading when the setup of one that timed out ends late",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const open = yield* gates("first", "second");
        yield* plugin(home, "first", gatedSetup("first", true));
        yield* plugin(home, "second", gatedSetup("second"));
        const fiber = yield* startedInBackground(home);
        yield* loadingOf(home, "@me/second", "setup");
        open("first");
        yield* Effect.sleep("100 millis");
        expect((yield* written(home)).loading).toStrictEqual({
          package: "@me/second",
          phase: "setup",
        });
        open("second");
        yield* Fiber.join(fiber);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.live(
    "is none after an error with a frame of pico's own and none of a plugin, and stays after one with no stack or only frames of node and dependencies",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        yield* alone("uncaughtException");
        const open = yield* gates("slow");
        yield* plugin(home, "slow", gatedSetup("slow"));
        let release = "";
        const fiber = yield* startedInBackground(home, [], (dir) => (release = dir));
        yield* loadingOf(home, "@me/slow", "setup");
        threw("a string");
        expect((yield* written(home)).loading?.package).toBe("@me/slow");
        expect(exitedWith(1)).toBe(0);
        expect((yield* written(home)).off).toStrictEqual([]);
        threw(thrownAt("from node", ["    at connect (node:net:1:1)"]));
        threw(
          thrownAt("a dependency", [
            `    at run (${release}/packages/host/node_modules/dep/index.js:5:3)`,
          ]),
        );
        expect((yield* written(home)).loading?.package).toBe("@me/slow");
        threw(thrownAt("pico's own", [`    at run (${release}/packages/host/src/layer.ts:5:3)`]));
        expect(yield* written(home)).toStrictEqual({ loading: null, off: [] });
        open("slow");
        yield* Fiber.join(fiber);
      }).pipe(Effect.scoped),
    30_000,
  );
});

describe("an error of pico's own whose frames are written in each form", () => {
  const forms: ReadonlyArray<readonly [string, (file: string) => string]> = [
    ["bare", (file) => `    at ${file}:5:3`],
    ["async bare", (file) => `    at async ${file}:5:3`],
    ["parenthesised", (file) => `    at run (${file}:5:3)`],
  ];
  for (const [name, frame] of forms) {
    it.live(
      `clears the loading plugin with a ${name} frame in the release and keeps it with one in its node_modules`,
      () =>
        Effect.gen(function* () {
          const home = yield* tempHome;
          yield* alone("uncaughtException");
          const open = yield* gates("slow");
          yield* plugin(home, "slow", gatedSetup("slow"));
          let release = "";
          const fiber = yield* startedInBackground(home, [], (dir) => (release = dir));
          yield* loadingOf(home, "@me/slow", "setup");
          threw(
            thrownAt("a dependency", [frame(`${release}/packages/host/node_modules/dep/index.js`)]),
          );
          expect((yield* written(home)).loading?.package).toBe("@me/slow");
          threw(thrownAt("pico's own", [frame(`${release}/packages/host/src/layer.ts`)]));
          expect(yield* written(home)).toStrictEqual({ loading: null, off: [] });
          open("slow");
          yield* Fiber.join(fiber);
        }).pipe(Effect.scoped),
      30_000,
    );
  }
});

describe("an exit that no plugin is recorded for", () => {
  it.live(
    "does not ask the launcher to start again at once, and the daemon's own restart still does",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        yield* plugin(home, "good");
        const { scope } = yield* start(home, "77");
        expect(exitedWith(3)).toBe(1);
        expect(exitedWith(0)).toBe(0);
        yield* Scope.close(scope, Exit.void);
        expect(exitedWith(3)).toBe(0);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.live(
    "names the plugin that is loading when the frame it shows is in a plugin that is off already",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        yield* plugin(home, "a", {
          "package.json": manifest("@me/a"),
          "index.ts": `process.emit("exit", 0);\n${named("me/a")}`,
        });
        yield* plugin(home, "b", {
          "package.json": manifest("@me/b"),
          "index.ts": `import "../a/index.ts";\n${named("me/b")}`,
        });
        yield* earlier(
          home,
          record("77", null, [{ package: "@me/a", reason: "it ended pico earlier" }]),
        );
        process.exitCode = 0;
        yield* start(home, "77");
        process.exitCode = 0;
        expect((yield* written(home)).off.map((one) => one.package)).toStrictEqual([
          "@me/a",
          "@me/b",
        ]);
      }).pipe(Effect.scoped),
    30_000,
  );
});

describe("a stack frame of a plugin", () => {
  it.live(
    "is looked for in lines that start with at, not in the message of the error",
    () =>
      Effect.gen(function* () {
        yield* alone("uncaughtException");
        const home = yield* tempHome;
        yield* plugin(home, "good");
        yield* plugin(home, "bad", {
          "package.json": manifest("@me/bad"),
          "index.ts": named("me/bad"),
        });
        yield* start(home, "77");
        threw(
          thrownAt(`failed (${home}/user/plugins/good/index.ts:1:2)`, [
            `    at f (${home}/user/plugins/bad/index.ts:3:9)`,
          ]),
        );
        expect((yield* written(home)).off.map((one) => one.package)).toStrictEqual(["@me/bad"]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.live(
    "is looked for after the message of the error, whose own lines that look like frames name nobody",
    () =>
      Effect.gen(function* () {
        yield* alone("uncaughtException");
        const home = yield* tempHome;
        yield* plugin(home, "innocent");
        yield* plugin(home, "source", {
          "package.json": manifest("@me/source"),
          "index.ts": named("me/source"),
        });
        yield* start(home, "77");
        threw(
          thrownAt(`Outer\n    at ${home}/user/plugins/innocent/index.ts:4:2`, [
            `    at f (${home}/user/plugins/source/index.ts:3:9)`,
          ]),
        );
        expect((yield* written(home)).off.map((one) => one.package)).toStrictEqual(["@me/source"]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.live(
    "keeps the loading plugin when a message of lines that look like frames of the release comes from a dependency",
    () =>
      Effect.gen(function* () {
        yield* alone("uncaughtException");
        const home = yield* tempHome;
        const open = yield* gates("slow");
        yield* plugin(home, "slow", gatedSetup("slow"));
        let release = "";
        const fiber = yield* startedInBackground(home, [], (dir) => (release = dir));
        yield* loadingOf(home, "@me/slow", "setup");
        threw(
          thrownAt(`Outer error:\n    at run (${release}/packages/host/src/layer.ts:5:3)\nmore`, [
            `    at run (${release}/packages/host/node_modules/dep/index.js:5:3)`,
          ]),
        );
        expect((yield* written(home)).loading?.package).toBe("@me/slow");
        open("slow");
        yield* Fiber.join(fiber);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.live(
    "names it whatever its folder or the home holds, in each form Bun prints a frame",
    () =>
      Effect.gen(function* () {
        yield* alone("uncaughtException");
        const parent = yield* tempHome;
        const folders = ["my plugin", "my (plugin)", "plain"];
        const homes = ["home with space", "home (copy)", "a b/(c)"];
        for (const [index, name] of homes.entries()) {
          const home = `${parent}/${name}`;
          const names = folders.map((_, at) => folders[(at + index) % folders.length] ?? "");
          for (const [at, folder] of names.entries())
            yield* plugin(home, folder, {
              "package.json": manifest(`@me/p${at}`),
              "index.ts": named(`me/p${at}`),
            });
          yield* start(home, "77");
          const frames = names.map((folder, at) => {
            const file = `${home}/user/plugins/${folder}/index.ts`;
            return (
              [`    at f (${file}:3:9)`, `    at ${file}:3:9`, `    at async f (${file}:3:9)`][
                at
              ] ?? ""
            );
          });
          for (const [at, frame] of frames.entries())
            threw(thrownAt(`boom ${at}`, ["    at g (/opt/pico/effect.js:1:1)", frame]));
          expect((yield* written(home)).off).toStrictEqual(
            names.map((folder, at) => ({
              package: `@me/p${at}`,
              reason: `it threw "boom ${at}" and nothing caught it, at ${folder}/index.ts:3; fix it, then run pico restart`,
            })),
          );
        }
      }).pipe(Effect.scoped),
    30_000,
  );

  it.live(
    "is the longest folder's when a plugin's folder lies inside another's",
    () =>
      Effect.gen(function* () {
        yield* alone("uncaughtException");
        const home = yield* tempHome;
        const work = yield* tempHome;
        yield* writeFile(`${work}/project/package.json`, manifest("@me/parent"));
        yield* writeFile(`${work}/project/index.ts`, named("me/parent"));
        yield* writeFile(`${work}/project/child/package.json`, manifest("@me/child"));
        yield* writeFile(`${work}/project/child/index.ts`, named("me/child"));
        yield* link(`${work}/project`, `${home}/user/plugins/a`);
        yield* link(`${work}/project/child`, `${home}/user/plugins/b`);
        yield* start(home, "77");
        const real = yield* Effect.flatMap(FileSystem.FileSystem, (fs) =>
          fs.realPath(`${work}/project/child/index.ts`),
        ).pipe(Effect.provide(BunFileSystem.layer));
        threw(thrownAt("boom", [`    at f (${real}:3:9)`]));
        expect((yield* written(home)).off.map(({ package: pkg }) => pkg)).toStrictEqual([
          "@me/child",
        ]);
      }).pipe(Effect.scoped),
    30_000,
  );
});

describe("a plugin's own listeners", () => {
  it.live(
    "keep pico from naming the plugin for an error that one of them handles, and from ending on a rejection that one of them handles",
    () =>
      Effect.gen(function* () {
        yield* alone("uncaughtException");
        yield* alone("unhandledRejection");
        const home = yield* tempHome;
        yield* plugin(home, "bad");
        yield* start(home, "77");
        const frame = `    at f (${home}/user/plugins/bad/index.ts:3:9)`;
        const handler = () => undefined;
        process.on("uncaughtException", handler);
        threw(thrownAt("handled", [frame]));
        expect((yield* written(home)).off).toStrictEqual([]);
        process.on("unhandledRejection", handler);
        process.emit("unhandledRejection", thrownAt("handled too", [frame]), Promise.resolve());
        expect((yield* written(home)).off).toStrictEqual([]);
        process.off("uncaughtException", handler);
        process.off("unhandledRejection", handler);
        threw(thrownAt("unhandled", [frame]));
        expect((yield* written(home)).off).toHaveLength(1);
      }).pipe(Effect.scoped),
    30_000,
  );
});

describe("a home without user plugins", () => {
  it.live(
    "has no record and no listener",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const before = process.listenerCount("exit");
        yield* start(home, "77");
        expect(yield* exists(recordFile(home))).toBe(false);
        expect(process.listenerCount("exit")).toBe(before);
      }).pipe(Effect.scoped),
    30_000,
  );
});

describe("a record that cannot be removed when the daemon stops", () => {
  it.live("is logged and the stop goes on", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      yield* plugin(home, "good");
      const { scope } = yield* start(home, "77");
      yield* Effect.promise(async () => {
        const fs = await import("node:fs");
        fs.rmSync(recordFile(home));
        fs.mkdirSync(recordFile(home));
      });
      process.exitCode = 0;
      yield* Scope.close(scope, Exit.void);
      expect(process.exitCode).toBe(0);
      expect(exitedWith(0)).toBe(0);
    }).pipe(Effect.scoped),
  );
});
