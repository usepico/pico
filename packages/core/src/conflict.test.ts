import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";
import * as Core from "@pico/core";
import {
  Action,
  Actions,
  Decision,
  type HandlerOptions,
  Hooks,
  Lifecycle,
  Plugin,
} from "@pico/plugin-api";
import { settled } from "../test/plugins.ts";
import { coreLayer, probe } from "../test/probe.ts";

type Log = Ref.Ref<ReadonlyArray<string>>;

const append = (log: Log, line: string) => Ref.update(log, (lines) => [...lines, line]);

const settles = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.gen(function* () {
    const waiting = yield* Effect.forkChild(Effect.timeoutOption(effect, "1 second"));
    yield* TestClock.adjust("1 second");
    return yield* Fiber.join(waiting);
  });

const runs = { run: { run: () => Effect.succeed({}) } };
const ran = Action.command({ description: "Run.", output: Schema.Struct({}) });
const Stopped = Plugin.api("test/a", { actions: { run: ran } });
const Dependent = Plugin.api("test/b", { actions: { run: ran } });
const Keeper = Plugin.api("test/keeper", {});

const lived = (log: Log, id: string, stopped: Effect.Effect<void> = append(log, `close ${id}`)) =>
  Effect.gen(function* () {
    yield* append(log, `setup ${id}`);
    yield* Effect.addFinalizer(() => stopped);
    yield* Lifecycle.afterStartup(append(log, `work ${id}`));
  });

const passing = (options: HandlerOptions) =>
  Hooks.actionCall.on(
    { _tag: "Exists", target: "/action" },
    (_call, input) => Effect.succeed(Decision.continue(input)),
    options,
  );

const keeper = (log: Log) =>
  Plugin.define(Keeper, {
    setup: () => Effect.andThen(lived(log, Keeper.id), passing({ before: "*" })),
  });

const stopped = (log: Log, finalizer?: Effect.Effect<void>) =>
  Plugin.define(Stopped, {
    setup: () =>
      lived(log, Stopped.id, finalizer).pipe(
        Effect.andThen(passing({ before: [Keeper.id] })),
        Effect.as(runs),
      ),
  });

const wildcard = {
  _tag: "Off",
  reason: { _tag: "HookOrder", hook: "action.call", conflict: "wildcard", plugins: [Keeper.id] },
};

describe("a plugin a conflict turns off after its setup", () => {
  it.effect(
    "stops each plugin a conflict turns off after its setup, and each set-up plugin that requires one, dependents first and each in a boot step of its own, before recovery: its finalizers run, its afterStartup work never starts, its actions and hooks are gone",
    () =>
      Effect.gen(function* () {
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        const onBootStep = (step: Core.BootStep) =>
          append(log, `step ${step._tag}${"plugin" in step ? ` ${step.plugin}` : ""}`);
        const dependent = Plugin.define(Dependent, {
          requires: [Stopped],
          setup: () => Effect.as(lived(log, Dependent.id), runs),
        });
        yield* Effect.gen(function* () {
          expect(yield* settled(Actions.call(Stopped.actions.run, {}))).toBe(
            "Invalid: a_run cannot run: test/a is not loaded",
          );
          expect(Option.isNone(yield* Actions.find(Dependent.actions.run))).toBe(true);
          expect((yield* Core.HookOrders).actionCall.map(({ plugin }) => plugin)).toStrictEqual([
            "test/keeper",
          ]);
          expect(Object.fromEntries(yield* Core.PluginStatuses)).toMatchObject({
            "test/a": wildcard,
            "test/b": { _tag: "Off", reason: { _tag: "Requires", plugins: ["test/a"] } },
            "test/keeper": { _tag: "On" },
          });
        }).pipe(
          Effect.provide(
            probe({
              plugins: [keeper(log)],
              yielding: [stopped(log), dependent],
              optional: [Stopped, Dependent],
              onBootStep,
            }),
          ),
        );
        expect(yield* Ref.get(log)).toStrictEqual([
          "step OpenDatabase",
          "step SetUp test/a",
          "setup test/a",
          "step SetUp test/b",
          "setup test/b",
          "step SetUp test/keeper",
          "setup test/keeper",
          "step SetUp test/probe",
          "step Stop test/b",
          "close test/b",
          "step Stop test/a",
          "close test/a",
          "step Recover",
          "step StartWork",
          "work test/keeper",
          "close test/keeper",
        ]);
      }),
  );

  it.effect(
    "gives the stop of a plugin turned off after its setup 1 minute, then warns and boots on while it runs; its afterStartup work never starts, and shutdown waits for it",
    () =>
      Effect.gen(function* () {
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        const entered = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const scope = yield* Scope.make();
        const hung = append(log, "close test/a started").pipe(
          Effect.andThen(Deferred.succeed(entered, undefined)),
          Effect.andThen(Deferred.await(release)),
          Effect.andThen(append(log, "close test/a ended")),
        );
        const warnings: Array<unknown> = [];
        const warn = Logger.make(({ logLevel, message }) => {
          if (logLevel === "Warn") warnings.push(message);
        });
        const loading = yield* Effect.forkChild(
          Layer.buildWithScope(
            coreLayer({}, [
              { definition: keeper(log), settings: {}, yields: false },
              { definition: stopped(log, hung), settings: {}, yields: true },
            ]),
            scope,
          ).pipe(
            Effect.map((context) => Object.fromEntries(Context.get(context, Core.PluginStatuses))),
            Effect.provide(Logger.layer([warn])),
          ),
        );
        yield* Deferred.await(entered);
        yield* TestClock.adjust(Duration.subtract(Duration.minutes(1), Duration.millis(1)));
        expect(loading.pollUnsafe()).toBeUndefined();
        yield* TestClock.adjust(Duration.millis(1));
        expect(yield* settles(Fiber.join(loading))).toStrictEqual(
          Option.some({ "test/a": wildcard, "test/keeper": { _tag: "On" } }),
        );
        expect(warnings).toStrictEqual([
          [
            'test/a is off: its action.call handlers and those of test/keeper ask for an order that before: "*" or after: "*" contradicts',
          ],
          ["the cleanup of test/a still runs after 1m; the boot goes on without waiting for it"],
        ]);
        const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void));
        expect(yield* settles(Fiber.await(closing))).toStrictEqual(Option.none());
        yield* Deferred.succeed(release, undefined);
        expect(yield* settles(Fiber.join(closing))).toStrictEqual(Option.some(undefined));
        expect((yield* Ref.get(log)).filter((line) => line.includes("test/a"))).toStrictEqual([
          "setup test/a",
          "close test/a started",
          "close test/a ended",
        ]);
      }),
  );
});
