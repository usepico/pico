import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Core from "@pico/core";
import {
  Action,
  Actions,
  Decision,
  Delegate,
  Hook,
  Hooks,
  Keys,
  Plugin,
  PluginData,
  type Rule,
} from "@pico/plugin-api";
import { settled } from "../test/plugins.ts";
import { loadFailure, probe, statusesOf } from "../test/probe.ts";

const A = Plugin.api("test/a", {});
const B = Plugin.api("test/b", {});
const C = Plugin.api("test/c", {});

type Log = Ref.Ref<ReadonlyArray<string>>;
type Dependencies = NonNullable<Parameters<typeof Plugin.define>[1]["requires"]>;

const append = (log: Log, line: string) => Ref.update(log, (lines) => [...lines, line]);

const traced = (
  api: typeof A | typeof B | typeof C,
  log: Log,
  options: { readonly requires?: Dependencies; readonly after?: Effect.Effect<void, unknown> } = {},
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

  it.effect("fails with a LoadFailed whose message names the plugins and the reason", () =>
    Effect.gen(function* () {
      const log = yield* Ref.make<ReadonlyArray<string>>([]);
      const error = yield* Effect.flip(
        Effect.scoped(
          Layer.build(
            probe({
              plugins: [traced(A, log, { requires: [B] }), traced(B, log, { requires: [A] })],
            }),
          ),
        ),
      );
      expect(error.message).toBe("requires form a cycle: test/a requires test/b requires test/a");
    }),
  );

  it.effect("checks the set before any setup runs", () =>
    Effect.gen(function* () {
      const log = yield* Ref.make<ReadonlyArray<string>>([]);
      const shared = (api: typeof SharedA | typeof SharedB) =>
        Plugin.define(api, {
          setup: () =>
            Effect.as(append(log, `setup ${api.id}`), { run: { run: () => Effect.succeed({}) } }),
        });
      expect(yield* loadFailure({ plugins: [traced(A, log), traced(A, log)] })).toStrictEqual({
        _tag: "DuplicatePlugin",
        plugin: "test/a",
      });
      expect(yield* loadFailure({ plugins: [shared(SharedA), shared(SharedB)] })).toStrictEqual({
        _tag: "DuplicateAction",
        action: "shared_run",
        plugins: ["test/a", "test/b"],
      });
      expect(
        yield* loadFailure({
          plugins: [
            traced(A, log, { requires: [B] }),
            traced(B, log, { requires: [C] }),
            traced(C, log, { requires: [B] }),
          ],
        }),
      ).toStrictEqual({ _tag: "RequiresCycle", plugins: ["test/b", "test/c"] });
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
          Core.layer({
            database: ":memory:",
            plugins: [
              { definition: greeter, settings: { greeting: "Good morning" } },
              { definition: limiter, settings: { limit: 3 } },
            ],
          }),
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

  it.effect("gives plugins services that later PRs implement as defects naming that PR", () =>
    Effect.gen(function* () {
      const Titles = Plugin.api("test/titles", { hooks: { title: Hook.define(Schema.String) } });
      expect(
        yield* Effect.all([
          defectOf(Keys.changed("notes")),
          defectOf(PluginData.dir),
          defectOf(Hooks.context({ init: Effect.succeed, entry: Effect.succeed })),
          defectOf(Hooks.run(Titles.hooks.title, "Printer")),
          defectOf(Hooks.on(Titles.hooks.title, Effect.succeed)),
        ]),
      ).toStrictEqual([
        "Keys.changed arrives with the RPC PR",
        new Error("PluginData.dir arrives with the PR where the host chooses the data root"),
        "Hooks.context arrives with the Context PR",
        "Hooks.run arrives with the first plugin-defined hook",
        "Hooks.on arrives with the first plugin-defined hook",
      ]);
      expect(yield* settled(Actions.call(Delegating.actions.run, {}))).toBe(
        "Failed: Delegate.call arrives with the loop PR",
      );
    }).pipe(Effect.provide(probe({ plugins: [delegating], requires: [Delegating] }))),
  );
});

const Delegating = Plugin.api("test/delegating", {
  actions: {
    run: Action.command({
      description: "Call an action by name through Delegate.",
      delegates: true,
      input: Schema.Struct({}),
      output: Schema.Struct({}),
    }),
  },
});

const delegating = Plugin.define(Delegating, {
  setup: () =>
    Effect.succeed({
      run: { run: () => Effect.as(Delegate.call("echo_echo", { text: "Hi" }), {}) },
    }),
});

const sharedRun = Action.command({
  name: "shared_run",
  description: "Run.",
  input: Schema.Struct({}),
  output: Schema.Struct({}),
});
const SharedA = Plugin.api("test/a", { actions: { run: sharedRun } });
const SharedB = Plugin.api("test/b", { actions: { run: sharedRun } });
