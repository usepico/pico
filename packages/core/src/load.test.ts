import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Core from "@pico/core";
import {
  Action,
  Decision,
  Hook,
  type HandlerOptions,
  Hooks,
  Lifecycle,
  Plugin,
  PluginData,
  type Rule,
} from "@pico/plugin-api";
import { tempDir } from "../test/fixtures.ts";
import { coreLayer, loadDefect, probe, statusesOf } from "../test/probe.ts";

const A = Plugin.api("test/a", {});
const B = Plugin.api("test/b", {});
const C = Plugin.api("test/c", {});
const D = Plugin.api("test/d", {});
const E = Plugin.api("test/e", {});
const F = Plugin.api("test/f", {});

type Log = Ref.Ref<ReadonlyArray<string>>;
type Dependencies = NonNullable<Parameters<typeof Plugin.define>[1]["requires"]>;

const append = (log: Log, line: string) => Ref.update(log, (lines) => [...lines, line]);

const traced = (
  api: typeof A | typeof B | typeof C | typeof D | typeof E | typeof F,
  log: Log,
  options: {
    readonly requires?: Dependencies;
    readonly after?: Effect.Effect<void, unknown, Lifecycle>;
  } = {},
) =>
  Plugin.define(api, {
    requires: options.requires ?? [],
    setup: () =>
      Effect.gen(function* () {
        yield* append(log, `setup ${api.id}`);
        yield* Effect.addFinalizer(() => append(log, `close ${api.id}`));
        yield* options.after ?? Effect.void;
      }),
  });

const loaded = (plugins: NonNullable<Parameters<typeof probe>[0]["plugins"]>) =>
  Effect.scoped(Layer.build(probe({ plugins })));

const defectOf = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.exit(effect), (exit) =>
    Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined,
  );

describe("Core.layer", () => {
  it.effect(
    "sets plugins up one at a time, each after the plugins it requires and otherwise by plugin id, and closes them in reverse",
    () =>
      Effect.gen(function* () {
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        yield* loaded([traced(C, log), traced(A, log, { requires: [C] }), traced(B, log)]);
        expect(yield* Ref.get(log)).toStrictEqual([
          "setup test/b",
          "setup test/c",
          "setup test/a",
          "close test/a",
          "close test/c",
          "close test/b",
        ]);
      }),
  );

  it.effect(
    "reports each boot step as it starts: opening pico.db, each setup but none for a plugin that requires one that is off, recovering runs, then starting the afterStartup work",
    () =>
      Effect.gen(function* () {
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        const worked = yield* Deferred.make<void>();
        const onBootStep = (step: Core.BootStep) =>
          append(log, step._tag === "SetUp" ? `step SetUp ${step.plugin}` : `step ${step._tag}`);
        const work = Lifecycle.afterStartup(
          Effect.andThen(append(log, "work test/a"), Deferred.succeed(worked, undefined)),
        );
        const booted = (database: string) =>
          Effect.scoped(
            Layer.build(
              Core.layer({
                database,
                data: "/test/data",
                plugins: [traced(A, log, { after: work }), traced(B, log, { requires: [C] })].map(
                  (definition) => ({ definition, settings: {}, yields: false }),
                ),
                onBootStep,
              }).pipe(Layer.provide(FileSystem.layerNoop({ makeDirectory: () => Effect.void }))),
            ).pipe(Effect.andThen(Deferred.await(worked))),
          );
        yield* booted(":memory:");
        expect(yield* Ref.get(log)).toStrictEqual([
          "step OpenDatabase",
          "step SetUp test/a",
          "setup test/a",
          "step Recover",
          "step StartWork",
          "work test/a",
          "close test/a",
        ]);

        yield* Ref.set(log, []);
        yield* Effect.flip(booted(`${yield* tempDir}/missing/pico.db`));
        expect(yield* Ref.get(log)).toStrictEqual(["step OpenDatabase"]);
      }),
  );

  it.effect(
    "closes a plugin's scope as soon as its setup fails, then sets up the rest and closes them in reverse",
    () =>
      Effect.gen(function* () {
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        yield* loaded([
          traced(A, log),
          traced(B, log, { after: Effect.fail("the config server is unreachable") }),
          traced(C, log),
        ]);
        expect(yield* Ref.get(log)).toStrictEqual([
          "setup test/a",
          "setup test/b",
          "close test/b",
          "setup test/c",
          "close test/c",
          "close test/a",
        ]);
      }),
  );

  it.effect(
    "ends with a defect before any setup runs when plugins that do not yield conflict: one id twice, one action name, or requires in a cycle",
    () =>
      Effect.gen(function* () {
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        const shared = (api: typeof SharedA | typeof SharedB) =>
          Plugin.define(api, {
            setup: () =>
              Effect.as(append(log, `setup ${api.id}`), { run: { run: () => Effect.succeed({}) } }),
          });
        expect(
          yield* Effect.all([
            loadDefect({ plugins: [traced(A, log), traced(A, log)] }),
            loadDefect({ plugins: [shared(SharedA), shared(SharedB)] }),
            loadDefect({
              plugins: [traced(A, log, { requires: [B] }), traced(B, log, { requires: [A] })],
            }),
            loadDefect({
              plugins: [
                traced(A, log, { requires: [B] }),
                traced(B, log, { requires: [C] }),
                traced(C, log, { requires: [B] }),
              ],
            }),
          ]),
        ).toStrictEqual([
          "died: test/a is enabled twice",
          "died: shared_run is defined by both test/a and test/b",
          "died: requires form a cycle: test/a requires test/b requires test/a",
          "died: requires form a cycle: test/b requires test/c requires test/b",
        ]);
        expect(yield* Ref.get(log)).toStrictEqual([]);
      }),
  );

  it.effect(
    "turns off before any setup each plugin that yields and defines an action another plugin defines, or whose requires form a cycle, then the plugins that require them",
    () =>
      Effect.gen(function* () {
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        const shared = (api: typeof SharedA | typeof SharedB | typeof SharedC) =>
          Plugin.define(api, {
            setup: () =>
              Effect.as(append(log, `setup ${api.id}`), { run: { run: () => Effect.succeed({}) } }),
          });
        const duplicate = (plugins: ReadonlyArray<string>) => ({
          _tag: "Off",
          reason: { _tag: "DuplicateAction", action: "shared_run", plugins },
        });
        const cycle = (plugins: ReadonlyArray<string>) => ({
          _tag: "Off",
          reason: { _tag: "RequiresCycle", plugins },
        });
        const requires = (plugins: ReadonlyArray<string>) => ({
          _tag: "Off",
          reason: { _tag: "Requires", plugins },
        });
        expect(
          yield* statusesOf({ plugins: [shared(SharedA)], yielding: [shared(SharedB)] }),
        ).toMatchObject({ "test/a": { _tag: "On" }, "test/b": duplicate(["test/a"]) });
        expect(
          yield* statusesOf({ yielding: [shared(SharedA), shared(SharedB), shared(SharedC)] }),
        ).toMatchObject({
          "test/a": duplicate(["test/b", "test/c"]),
          "test/b": duplicate(["test/a", "test/c"]),
          "test/c": duplicate(["test/a", "test/b"]),
        });
        expect(yield* Ref.get(log)).toStrictEqual(["setup test/a"]);
        yield* Ref.set(log, []);
        expect(
          yield* statusesOf({
            plugins: [traced(D, log, { requires: [E] })],
            yielding: [
              traced(A, log, { requires: [B] }),
              traced(B, log, { requires: [C] }),
              traced(C, log, { requires: [A] }),
              traced(E, log, { requires: [E] }),
              traced(F, log, { requires: [B] }),
            ],
          }),
        ).toMatchObject({
          "test/a": cycle(["test/b", "test/c"]),
          "test/b": cycle(["test/c", "test/a"]),
          "test/c": cycle(["test/a", "test/b"]),
          "test/d": requires(["test/e"]),
          "test/e": cycle([]),
          "test/f": requires(["test/b"]),
        });
        expect(yield* Ref.get(log)).toStrictEqual([]);
      }),
  );

  it.effect(
    "turns off only the plugins that yield in a cycle, and a plugin that yields and defines one action name twice",
    () =>
      Effect.gen(function* () {
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        const Twice = Plugin.api("test/twice", { actions: { one: sharedRun, two: sharedRun } });
        expect(
          yield* statusesOf({
            plugins: [traced(A, log, { requires: [B] })],
            yielding: [
              traced(B, log, { requires: [A] }),
              Plugin.define(Twice, {
                setup: () =>
                  Effect.succeed({
                    one: { run: () => Effect.succeed({}) },
                    two: { run: () => Effect.succeed({}) },
                  }),
              }),
            ],
          }),
        ).toMatchObject({
          "test/a": { _tag: "Off", reason: { _tag: "Requires", plugins: ["test/b"] } },
          "test/b": { _tag: "Off", reason: { _tag: "RequiresCycle", plugins: ["test/a"] } },
          "test/twice": {
            _tag: "Off",
            reason: { _tag: "DuplicateAction", action: "shared_run", plugins: [] },
          },
        });
      }),
  );

  it.effect(
    "settles first each conflict a plugin that does not yield is part of, so a plugin that yields stays on when it conflicts only with one already turned off",
    () =>
      Effect.gen(function* () {
        const action = (name: string) =>
          Action.command({ name, description: "Run.", output: Schema.Struct({}) });
        const run = { run: () => Effect.succeed({}) };
        const Kept = Plugin.api("test/kept", { actions: { zeta: action("zeta_run") } });
        const Both = Plugin.api("test/both", {
          actions: { alpha: action("alpha_run"), zeta: action("zeta_run") },
        });
        const Alpha = Plugin.api("test/alpha", { actions: { alpha: action("alpha_run") } });
        expect(
          yield* statusesOf({
            plugins: [Plugin.define(Kept, { setup: () => Effect.succeed({ zeta: run }) })],
            yielding: [
              Plugin.define(Both, { setup: () => Effect.succeed({ alpha: run, zeta: run }) }),
              Plugin.define(Alpha, { setup: () => Effect.succeed({ alpha: run }) }),
            ],
          }),
        ).toMatchObject({
          "test/kept": { _tag: "On" },
          "test/both": {
            _tag: "Off",
            reason: { _tag: "DuplicateAction", action: "zeta_run", plugins: ["test/kept"] },
          },
          "test/alpha": { _tag: "On" },
        });
      }),
  );

  it.effect(
    "settles an order conflict as it finds it: plugins that yield and order their hooks in a cycle all go off, even when one of them also forms a cycle with a plugin that does not yield; on a requires cycle, every plugin goes off either way",
    () =>
      Effect.gen(function* () {
        const ordering = (api: typeof A | typeof B | typeof C, options: HandlerOptions) =>
          Plugin.define(api, {
            setup: () =>
              Hooks.actionCall.on(
                { _tag: "Exists", target: "/action" },
                (_call, input) => Effect.succeed(Decision.continue(input)),
                options,
              ),
          });
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        const cycle = (plugins: ReadonlyArray<string>) => ({
          _tag: "Off",
          reason: { _tag: "HookOrder", hook: "action.call", conflict: "cycle", plugins },
        });
        expect(
          yield* statusesOf({
            plugins: [ordering(C, {}), traced(F, log, { requires: [E] })],
            yielding: [
              ordering(A, { before: [B.id] }),
              ordering(B, { before: [A.id, C.id], after: [C.id] }),
              traced(D, log, { requires: [E] }),
              traced(E, log, { requires: [D, F] }),
            ],
          }),
        ).toMatchObject({
          "test/a": cycle(["test/b"]),
          "test/b": cycle(["test/a"]),
          "test/c": { _tag: "On" },
          "test/d": { _tag: "Off", reason: { _tag: "RequiresCycle", plugins: ["test/e"] } },
          "test/e": { _tag: "Off", reason: { _tag: "RequiresCycle", plugins: ["test/d"] } },
          "test/f": { _tag: "Off", reason: { _tag: "Requires", plugins: ["test/e"] } },
        });
        expect(yield* Ref.get(log)).toStrictEqual([]);
      }),
  );

  it.effect("gives each setup the settings the host decoded for its plugin", () =>
    Effect.gen(function* () {
      const log = yield* Ref.make<ReadonlyArray<string>>([]);
      const greeter = Plugin.define(A, {
        settings: Schema.Struct({ greeting: Schema.String }),
        setup: ({ greeting }) => append(log, `test/a ${greeting}`),
      });
      const limiter = Plugin.define(B, {
        settings: Schema.Struct({ limit: Schema.Int }),
        setup: ({ limit }) => append(log, `test/b ${limit}`),
      });
      yield* Effect.scoped(
        Layer.build(
          coreLayer({}, [
            { definition: greeter, settings: { greeting: "Good morning" }, yields: false },
            { definition: limiter, settings: { limit: 3 }, yields: false },
          ]),
        ),
      );
      expect(yield* Ref.get(log)).toStrictEqual(["test/a Good morning", "test/b 3"]);
    }),
  );

  it.effect("rejects an action.call handler registered after startup finished", () =>
    Effect.gen(function* () {
      expect(
        yield* defectOf(
          Hooks.actionCall.on({ _tag: "Exists", target: "/action" }, (_call, input) =>
            Effect.succeed(Decision.continue(input)),
          ),
        ),
      ).toBe(
        "test/probe registered an action.call handler after startup finished; register hooks in setup",
      );
    }).pipe(Effect.provide(probe({}))),
  );

  it.effect("turns a plugin Off when its setup registers a rule that does not decode", () =>
    Effect.gen(function* () {
      const guard = (rule: Rule) =>
        Plugin.define(C, {
          setup: () =>
            Hooks.actionCall.on(
              rule,
              () => Effect.succeed(Decision.block("Notes stay unchanged today.")),
              { after: "*" },
            ),
        });
      const broken: ReadonlyArray<Rule> = [
        { _tag: "Regex", target: "/action", regex: "notes_(" },
        { _tag: "Eq", target: "action", is: "notes_add" },
        { _tag: "Some", target: "/input/tags", rule: { _tag: "Exists", target: "label" } },
      ];
      expect(
        yield* Effect.forEach(broken, (rule) =>
          Effect.map(statusesOf({ plugins: [guard(rule)] }), (statuses) => statuses["test/c"]),
        ),
      ).toStrictEqual(
        ['at ["regex"]', 'at ["target"]', 'at ["rule"]["target"]'].map((path) => ({
          _tag: "Off",
          reason: { _tag: "SetupFailed", message: expect.stringContaining(path) },
        })),
      );
    }),
  );

  it.effect(
    "gives each plugin <data>/<name> as its PluginData.dir, made before its setup runs",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const data = `${yield* tempDir}/data`;
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        const afterwards = yield* Deferred.make<string>();
        const keeper = Plugin.define(A, {
          setup: () =>
            Effect.gen(function* () {
              const dir = yield* PluginData.dir;
              yield* append(log, `${dir} ${(yield* fs.exists(dir)) ? "exists" : "is missing"}`);
              yield* Lifecycle.afterStartup(Deferred.complete(afterwards, PluginData.dir));
            }),
        });
        const statuses = yield* Effect.map(
          Layer.build(coreLayer({ data }, [{ definition: keeper, settings: {}, yields: false }])),
          (context) => Object.fromEntries(Context.get(context, Core.PluginStatuses)),
        );
        expect(statuses).toStrictEqual({ "test/a": { _tag: "On" } });
        expect(yield* Ref.get(log)).toStrictEqual([`${data}/a exists`]);
        expect(yield* Deferred.await(afterwards)).toBe(`${data}/a`);
      }).pipe(Effect.provide(BunFileSystem.layer)),
  );

  it.effect("turns a plugin Off before its setup when its data directory cannot be made", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* tempDir;
      yield* fs.writeFileString(`${root}/data`, "a file where the data directory belongs");
      const log = yield* Ref.make<ReadonlyArray<string>>([]);
      const statuses = yield* Effect.map(
        Layer.build(
          coreLayer({ data: `${root}/data` }, [
            { definition: traced(A, log), settings: {}, yields: false },
          ]),
        ),
        (context) => Object.fromEntries(Context.get(context, Core.PluginStatuses)),
      );
      expect(statuses).toStrictEqual({
        "test/a": {
          _tag: "Off",
          reason: { _tag: "SetupFailed", message: expect.stringContaining(`${root}/data/a`) },
        },
      });
      expect(yield* Ref.get(log)).toStrictEqual([]);
    }).pipe(Effect.provide(BunFileSystem.layer)),
  );

  it.effect("gives plugins services that later PRs implement as defects naming that PR", () =>
    Effect.gen(function* () {
      const Titles = Plugin.api("test/titles", { hooks: { title: Hook.define(Schema.String) } });
      expect(
        yield* Effect.all([
          defectOf(Hooks.run(Titles.hooks.title, "Printer")),
          defectOf(Hooks.on(Titles.hooks.title, Effect.succeed)),
        ]),
      ).toStrictEqual([
        "Hooks.run arrives with the first plugin-defined hook",
        "Hooks.on arrives with the first plugin-defined hook",
      ]);
    }).pipe(Effect.provide(probe({}))),
  );
});

const sharedRun = Action.command({
  name: "shared_run",
  description: "Run.",
  output: Schema.Struct({}),
});
const SharedA = Plugin.api("test/a", { actions: { run: sharedRun } });
const SharedB = Plugin.api("test/b", { actions: { run: sharedRun } });
const SharedC = Plugin.api("test/c", { actions: { run: sharedRun } });
