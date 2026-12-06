import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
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
import * as Scheduler from "effect/Scheduler";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";
import * as Core from "@pico/core";
import { Action, Actions, Decision, Hooks, Plugin, Sessions, Transcript } from "@pico/plugin-api";
import { sessionId } from "../test/fixtures.ts";
import { Echo, echo, settled } from "../test/plugins.ts";
import { coreLayer, probe } from "../test/probe.ts";

const A = Plugin.api("test/a", {});
const B = Plugin.api("test/b", {});
const C = Plugin.api("test/c", {});
const D = Plugin.api("test/d", {});
const E = Plugin.api("test/e", {});

type Api = typeof A | typeof B | typeof C | typeof D | typeof E;
type Log = Ref.Ref<ReadonlyArray<string>>;
type Definition = Parameters<typeof Core.layer>[0]["plugins"][number]["definition"];
type Dependencies = NonNullable<Parameters<typeof Plugin.define>[1]["requires"]>;

const append = (log: Log, line: string) => Ref.update(log, (lines) => [...lines, line]);

const traced = (
  api: Api,
  log: Log,
  options: {
    readonly requires?: Dependencies;
    readonly optional?: Dependencies;
    readonly after?: Effect.Effect<void, unknown, Scope.Scope>;
  } = {},
) =>
  Plugin.define(api, {
    requires: options.requires ?? [],
    optional: options.optional ?? [],
    setup: () => Effect.andThen(append(log, `setup ${api.id}`), options.after ?? Effect.void),
  });

const statusesIn = (scope: Scope.Scope, plugins: ReadonlyArray<Definition>) =>
  Effect.map(
    Layer.buildWithScope(
      coreLayer(
        {},
        plugins.map((definition) => ({ definition, settings: {}, yields: false })),
      ),
      scope,
    ),
    (context) => Object.fromEntries(Context.get(context, Core.PluginStatuses)),
  );

const statuses = (plugins: ReadonlyArray<Definition>) =>
  Effect.scoped(Effect.flatMap(Effect.scope, (scope) => statusesIn(scope, plugins)));

const reasons = (cause: Cause.Cause<unknown>) =>
  cause.reasons.map((reason) =>
    reason._tag === "Interrupt"
      ? "an interruption"
      : reason._tag === "Die"
        ? reason.defect instanceof Error
          ? reason.defect.message
          : String(reason.defect)
        : String(reason.error),
  );

const warned = <A, E, R>(effect: Effect.Effect<A, E, R>) => {
  const warnings: unknown[] = [];
  const collector = Logger.make<unknown, void>(({ logLevel, message, cause }) => {
    if (logLevel === "Warn")
      warnings.push([...(Array.isArray(message) ? message : [message]), ...reasons(cause)]);
  });
  return { warnings, effect: Effect.provide(effect, Logger.layer([collector])) };
};

const ending = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isSuccess(exit)
    ? "success"
    : Cause.hasInterruptsOnly(exit.cause)
      ? "an interruption"
      : "a failure";

const settles = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.gen(function* () {
    const waiting = yield* Effect.forkChild(Effect.timeoutOption(effect, "1 second"));
    yield* TestClock.adjust("1 second");
    return yield* Fiber.join(waiting);
  });

const readsAfter = (log: Log, who: string, gate: Deferred.Deferred<void>) =>
  Transcript.useSync((transcript) =>
    Deferred.await(gate).pipe(
      Effect.andThen(Effect.exit(transcript.read(sessionId("S1")))),
      Effect.flatMap((exit) => append(log, `${who} read pico.db: ${ending(exit)}`)),
    ),
  );

// A fiber pauses every MaxOpsBeforeYield operations counted from its last resume, so a sweep of
// it pauses the load at each step around a setup. B's setup yields, so the load resumes right
// before it forks A's setup, whatever work the load does before its plugins. A's cleanup lets
// its setup go, so shutdown, which waits for the setup, ends even when the load never
// interrupted it.
const runsOnPastInterrupt = (opsBeforeYield: number, beforeInterrupt: Effect.Effect<void>) =>
  Effect.gen(function* () {
    const log = yield* Ref.make<ReadonlyArray<string>>([]);
    const started = yield* Deferred.make<void>();
    const resume = yield* Deferred.make<void>();
    const ended = yield* Deferred.make<void>();
    const loading = yield* Effect.forkChild(
      statuses([
        Plugin.define(B, { setup: () => Effect.yieldNow }),
        traced(A, log, {
          requires: [B],
          after: Effect.addFinalizer(() => Deferred.succeed(resume, undefined)).pipe(
            Effect.andThen(Deferred.succeed(started, undefined)),
            Effect.andThen(Deferred.await(resume)),
            Effect.andThen(append(log, "ran on")),
            Effect.ensuring(Deferred.succeed(ended, undefined)),
          ),
        }),
      ]).pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, opsBeforeYield)),
    );
    yield* Deferred.await(started);
    yield* beforeInterrupt;
    yield* Fiber.interrupt(loading);
    yield* Deferred.await(ended);
    return (yield* Ref.get(log)).includes("ran on");
  });

const deadlineThen = (yields: number) =>
  Effect.gen(function* () {
    yield* TestClock.adjust("1 minute");
    for (let step = 0; step < yields; step++) yield* Effect.yieldNow;
  });

// The setup ignores interruption, so it runs on past the interrupted load and reads pico.db after.
const readsPastInterrupt = (when: "while the load waits for it" | "as the load turns it Off") =>
  Effect.gen(function* () {
    const log = yield* Ref.make<ReadonlyArray<string>>([]);
    const started = yield* Deferred.make<void>();
    const stopped = yield* Deferred.make<void>();
    const read = yield* Deferred.make<void>();
    const interruptsAtOff = Logger.make<unknown, void>(({ message, fiber }) => {
      if (when === "as the load turns it Off" && String(message).startsWith("test/a is off"))
        fiber.interruptUnsafe();
    });
    const loading = yield* Effect.forkChild(
      statuses([
        Plugin.define(A, {
          setup: () =>
            Effect.flatMap(readsAfter(log, "the setup", stopped), (late) =>
              Effect.uninterruptible(
                Deferred.succeed(started, undefined).pipe(
                  Effect.andThen(late),
                  Effect.andThen(Deferred.succeed(read, undefined)),
                ),
              ),
            ),
        }),
      ]).pipe(Effect.provide(Logger.layer([interruptsAtOff]))),
    );
    yield* Deferred.await(started);
    if (when === "as the load turns it Off") yield* TestClock.adjust("1 minute");
    else {
      yield* Effect.forkChild(Effect.andThen(Effect.sleep("1 second"), Fiber.interrupt(loading)));
      yield* TestClock.adjust("1 second");
    }
    const early = loading.pollUnsafe() === undefined ? [] : ["the load ended before the setup"];
    yield* Deferred.succeed(stopped, undefined);
    yield* Deferred.await(read);
    yield* Fiber.await(loading);
    return [...early, ...(yield* Ref.get(log))];
  });

const failed = (message: string) => ({
  _tag: "Off",
  reason: { _tag: "SetupFailed", message },
});

const chain = (log: Log) => [
  traced(A, log, { requires: [B, D, E] }),
  traced(B, log, { requires: [C] }),
  traced(C, log, { after: Effect.fail("the config server is unreachable") }),
  traced(D, log, { after: Effect.die(new Error("the cache is corrupt")) }),
  traced(E, log, { optional: [C] }),
];

const Doomed = Plugin.api("test/doomed", {
  actions: {
    run: Action.command({
      description: "Run.",
      output: Schema.Struct({}),
    }),
  },
});

const doomed = Plugin.define(Doomed, {
  setup: () =>
    Hooks.actionCall
      .on(
        { _tag: "Eq", target: "/action", is: "echo_echo" },
        () => Effect.succeed(Decision.block("test/doomed blocks every echo")),
        { after: "*" },
      )
      .pipe(Effect.andThen(Effect.fail("the config server is unreachable"))),
});

describe("Core.PluginStatuses", () => {
  it.effect("turns a plugin Off when its setup fails or dies, and sets up the others", () =>
    Effect.gen(function* () {
      const log = yield* Ref.make<ReadonlyArray<string>>([]);
      expect(
        yield* statuses([
          traced(A, log, { after: Effect.fail("the config server is unreachable") }),
          traced(B, log, { after: Effect.die(new Error("the cache is corrupt")) }),
          traced(C, log),
        ]),
      ).toStrictEqual({
        "test/a": failed("the config server is unreachable"),
        "test/b": failed("the cache is corrupt"),
        "test/c": { _tag: "On" },
      });
    }),
  );

  it.effect(
    "gives a setup 1 minute, then turns its plugin Off, closes its scope and sets up the rest",
    () =>
      Effect.gen(function* () {
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        const { warnings, effect } = warned(
          statuses([
            traced(A, log, {
              after: Effect.andThen(
                Effect.addFinalizer((exit) => append(log, `close test/a after ${ending(exit)}`)),
                Effect.onInterrupt(Effect.never, () => append(log, "interrupt test/a")),
              ),
            }),
            traced(B, log),
          ]),
        );
        const loading = yield* Effect.forkChild(effect);
        yield* TestClock.adjust(Duration.subtract(Duration.minutes(1), Duration.millis(1)));
        expect(loading.pollUnsafe()).toBeUndefined();
        yield* TestClock.adjust(Duration.millis(1));
        expect(yield* Fiber.join(loading)).toStrictEqual({
          "test/a": { _tag: "Off", reason: { _tag: "SetupTimedOut", after: Duration.minutes(1) } },
          "test/b": { _tag: "On" },
        });
        expect(yield* Ref.get(log)).toStrictEqual([
          "setup test/a",
          "interrupt test/a",
          "close test/a after an interruption",
          "setup test/b",
        ]);
        expect(warnings).toStrictEqual([["test/a is off: its setup ran longer than 1m"]]);
      }),
  );

  it.effect(
    "gives up at 1 minute on a setup that cannot be interrupted, sets up the rest, and releases what that setup acquires later",
    () =>
      Effect.gen(function* () {
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        const opened = yield* Deferred.make<void>();
        const released = yield* Deferred.make<void>();
        const scope = yield* Scope.make();
        const loading = yield* Effect.forkChild(
          statusesIn(scope, [
            traced(A, log, {
              after: Effect.acquireRelease(Deferred.await(opened), () =>
                Effect.andThen(
                  append(log, "release test/a"),
                  Deferred.succeed(released, undefined),
                ),
              ),
            }),
            traced(B, log),
          ]),
        );
        yield* TestClock.adjust("1 minute");
        expect(yield* settles(Fiber.join(loading))).toStrictEqual(
          Option.some({
            "test/a": {
              _tag: "Off",
              reason: { _tag: "SetupTimedOut", after: Duration.minutes(1) },
            },
            "test/b": { _tag: "On" },
          }),
        );
        yield* Deferred.succeed(opened, undefined);
        expect(yield* settles(Deferred.await(released))).toStrictEqual(Option.some(undefined));
        expect(yield* Ref.get(log)).toStrictEqual([
          "setup test/a",
          "setup test/b",
          "release test/a",
        ]);
        expect(yield* settles(Scope.close(scope, Exit.void))).toStrictEqual(Option.some(undefined));
      }),
  );

  it.effect(
    "interrupts a setup that is still running when the layer build is interrupted, wherever the scheduler pauses the load",
    () =>
      Effect.gen(function* () {
        const left: number[] = [];
        for (let ops = 1; ops <= 64; ops++)
          if (yield* runsOnPastInterrupt(ops, Effect.void)) left.push(ops);
        expect(left).toStrictEqual([]);
      }),
  );

  it.effect(
    "interrupts a setup at its deadline even when the layer build is interrupted right after the deadline",
    () =>
      Effect.gen(function* () {
        const left: string[] = [];
        for (let yields = 0; yields < 8; yields++)
          for (let ops = 1; ops <= 32; ops++)
            if (yield* runsOnPastInterrupt(ops, deadlineThen(yields)))
              left.push(`${ops} ops, ${yields} yields`);
        expect(left).toStrictEqual([]);
      }),
  );

  it.effect(
    "keeps pico.db open until a setup that ignores interruption ends, when the layer build is interrupted while it waits for the setup or as it turns the plugin Off at the deadline",
    () =>
      Effect.gen(function* () {
        const order = ["the setup read pico.db: success"];
        expect({
          waiting: yield* readsPastInterrupt("while the load waits for it"),
          off: yield* readsPastInterrupt("as the load turns it Off"),
        }).toStrictEqual({ waiting: order, off: order });
      }),
  );

  it.effect(
    "moves on without waiting for the cleanup of a setup that timed out or failed, even when a scoped child of it cannot be interrupted",
    () =>
      Effect.gen(function* () {
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        const freed = yield* Deferred.make<void>();
        const stuck = Effect.gen(function* () {
          const entered = yield* Deferred.make<void>();
          yield* Effect.forkScoped(
            Effect.uninterruptible(
              Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(freed)),
            ),
          );
          yield* Deferred.await(entered);
        });
        const scope = yield* Scope.make();
        const loading = yield* Effect.forkDetach(
          statusesIn(scope, [
            traced(A, log, { after: Effect.andThen(stuck, Effect.never) }),
            traced(B, log, {
              after: Effect.andThen(stuck, Effect.fail("the config server is unreachable")),
            }),
            traced(C, log),
          ]),
        );
        yield* TestClock.adjust("1 minute");
        expect(yield* settles(Fiber.join(loading))).toStrictEqual(
          Option.some({
            "test/a": {
              _tag: "Off",
              reason: { _tag: "SetupTimedOut", after: Duration.minutes(1) },
            },
            "test/b": failed("the config server is unreachable"),
            "test/c": { _tag: "On" },
          }),
        );
        expect(yield* Ref.get(log)).toStrictEqual(["setup test/a", "setup test/b", "setup test/c"]);
        yield* Deferred.succeed(freed, undefined);
        expect(yield* settles(Scope.close(scope, Exit.void))).toStrictEqual(Option.some(undefined));
      }),
  );

  it.effect(
    "waits at shutdown, before it closes pico.db, for the cleanup of a failed setup and for a setup past its deadline, which the load did not wait for, and interrupts neither, so a late failure is still reported",
    () =>
      Effect.gen(function* () {
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        const cleaned = yield* Deferred.make<void>();
        const stopped = yield* Deferred.make<void>();
        const started = yield* Deferred.make<void>();
        const scope = yield* Scope.make();
        const { warnings, effect } = warned(
          statusesIn(scope, [
            Plugin.define(A, {
              setup: () =>
                Effect.gen(function* () {
                  const cleanup = yield* readsAfter(log, "the cleanup of test/a", cleaned);
                  yield* Effect.addFinalizer(() => cleanup);
                  return yield* Effect.fail("the config server is unreachable");
                }),
            }),
            Plugin.define(B, {
              setup: () =>
                Effect.flatMap(readsAfter(log, "the setup of test/b", stopped), (late) =>
                  Effect.uninterruptible(
                    Deferred.succeed(started, undefined).pipe(
                      Effect.andThen(late),
                      Effect.andThen(Effect.die(new Error("the socket would not close"))),
                    ),
                  ),
                ),
            }),
            traced(C, log),
          ]),
        );
        const loading = yield* Effect.forkChild(effect);
        yield* Deferred.await(started);
        yield* TestClock.adjust("1 minute");
        expect(yield* settles(Fiber.join(loading))).toStrictEqual(
          Option.some({
            "test/a": failed("the config server is unreachable"),
            "test/b": {
              _tag: "Off",
              reason: { _tag: "SetupTimedOut", after: Duration.minutes(1) },
            },
            "test/c": { _tag: "On" },
          }),
        );
        const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void));
        expect(yield* settles(Fiber.await(closing))).toStrictEqual(Option.none());
        yield* Deferred.succeed(stopped, undefined);
        expect(yield* settles(Fiber.await(closing))).toStrictEqual(Option.none());
        yield* Deferred.succeed(cleaned, undefined);
        expect(yield* settles(Fiber.join(closing))).toStrictEqual(Option.some(undefined));
        expect(yield* Ref.get(log)).toStrictEqual([
          "setup test/c",
          "the setup of test/b read pico.db: success",
          "the cleanup of test/a read pico.db: success",
        ]);
        expect(warnings).toContainEqual([
          "the setup of test/b failed after its deadline",
          "the socket would not close",
          "an interruption",
        ]);
      }),
  );

  it.effect(
    "warns naming the plugin when a setup it gave up on at the deadline fails later, its late cleanup included",
    () =>
      Effect.gen(function* () {
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        const opened = yield* Deferred.make<void>();
        const released = yield* Deferred.make<void>();
        const scope = yield* Scope.make();
        const { warnings, effect } = warned(
          statusesIn(scope, [
            traced(A, log, {
              after: Effect.acquireRelease(Deferred.await(opened), () =>
                Effect.andThen(
                  Deferred.succeed(released, undefined),
                  Effect.die(new Error("the socket would not close")),
                ),
              ),
            }),
            traced(B, log),
          ]),
        );
        const loading = yield* Effect.forkChild(effect);
        yield* TestClock.adjust("1 minute");
        expect(yield* settles(Fiber.join(loading))).toStrictEqual(
          Option.some({
            "test/a": {
              _tag: "Off",
              reason: { _tag: "SetupTimedOut", after: Duration.minutes(1) },
            },
            "test/b": { _tag: "On" },
          }),
        );
        yield* Deferred.succeed(opened, undefined);
        expect(yield* settles(Deferred.await(released))).toStrictEqual(Option.some(undefined));
        expect(warnings).toStrictEqual([
          ["test/a is off: its setup ran longer than 1m"],
          [
            "the setup of test/a failed after its deadline",
            "the socket would not close",
            "an interruption",
          ],
        ]);
        expect(yield* settles(Scope.close(scope, Exit.void))).toStrictEqual(Option.some(undefined));
      }),
  );

  it.effect(
    "keeps loading when the cleanup of a failed setup dies or interrupts itself, and warns once with its whole cause, naming the plugin",
    () =>
      Effect.gen(function* () {
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        const failing = (...finalizers: ReadonlyArray<Effect.Effect<void>>) =>
          Effect.andThen(
            Effect.forEach(finalizers, (finalizer) => Effect.addFinalizer(() => finalizer), {
              discard: true,
            }),
            Effect.fail("the config server is unreachable"),
          );
        const { warnings, effect } = warned(
          statuses([
            traced(A, log, {
              after: failing(
                Effect.die(new Error("the lock file is gone")),
                Effect.die(new Error("the socket is gone")),
              ),
            }),
            traced(B, log, { after: failing(Effect.interrupt) }),
            traced(C, log),
          ]),
        );
        expect(yield* effect).toStrictEqual({
          "test/a": failed("the config server is unreachable"),
          "test/b": failed("the config server is unreachable"),
          "test/c": { _tag: "On" },
        });
        expect(yield* Ref.get(log)).toStrictEqual(["setup test/a", "setup test/b", "setup test/c"]);
        expect(warnings).toStrictEqual([
          ["test/a is off: its setup failed: the config server is unreachable"],
          ["the cleanup of test/a failed", "the socket is gone", "the lock file is gone"],
          ["test/b is off: its setup failed: the config server is unreachable"],
          ["the cleanup of test/b failed", "an interruption"],
        ]);
      }),
  );

  it.effect(
    "drops what an Off plugin registered, so its action.call handlers never run and an optional dependent finds none of its actions",
    () =>
      Effect.gen(function* () {
        expect(yield* settled(Actions.call(Echo.actions.echo, { text: "Hi" }))).toBe("succeeded");
        expect(Option.isNone(yield* Actions.find(Doomed.actions.run))).toBe(true);
        expect(yield* settled(Actions.call(Doomed.actions.run, {}))).toBe(
          "Invalid: doomed_run cannot run: test/doomed is not loaded",
        );
      }).pipe(
        Effect.provide(probe({ plugins: [echo, doomed], requires: [Echo], optional: [Doomed] })),
      ),
  );

  it.effect(
    "turns Off each plugin that requires an Off plugin without running its setup, naming only its direct requirements that are Off, and keeps On a plugin that lists one as optional",
    () =>
      Effect.gen(function* () {
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        expect(yield* statuses(chain(log))).toStrictEqual({
          "test/a": { _tag: "Off", reason: { _tag: "Requires", plugins: ["test/b", "test/d"] } },
          "test/b": { _tag: "Off", reason: { _tag: "Requires", plugins: ["test/c"] } },
          "test/c": failed("the config server is unreachable"),
          "test/d": failed("the cache is corrupt"),
          "test/e": { _tag: "On" },
        });
        expect(yield* Ref.get(log)).toStrictEqual(["setup test/c", "setup test/d", "setup test/e"]);
      }),
  );

  it.effect(
    "turns Off a plugin whose requirement is not enabled, and the plugins that require it, and loads the rest",
    () =>
      Effect.gen(function* () {
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        const Missing = Plugin.api("test/missing", {});
        const { warnings, effect } = warned(
          statuses([
            traced(A, log, { requires: [Missing] }),
            traced(B, log, { requires: [A] }),
            traced(C, log),
          ]),
        );
        expect(yield* effect).toStrictEqual({
          "test/a": { _tag: "Off", reason: { _tag: "Requires", plugins: ["test/missing"] } },
          "test/b": { _tag: "Off", reason: { _tag: "Requires", plugins: ["test/a"] } },
          "test/c": { _tag: "On" },
        });
        expect(yield* Ref.get(log)).toStrictEqual(["setup test/c"]);
        expect(warnings).toStrictEqual([
          ["test/a is off: it requires test/missing, which is not on"],
          ["test/b is off: it requires test/a, which is not on"],
        ]);
      }),
  );

  it.effect(
    "turns Off a plugin whose setup reaches past its types for Actions or Sessions, and the plugins that require it",
    () =>
      Effect.gen(function* () {
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        const bypass = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          effect as unknown as Effect.Effect<void>;
        expect(
          yield* statuses([
            echo,
            Plugin.define(A, {
              requires: [Echo],
              setup: () => bypass(Actions.call(Echo.actions.echo, { text: "Hi" })),
            }),
            Plugin.define(B, { setup: () => bypass(Sessions.exists(sessionId("S1"))) }),
            traced(C, log, { requires: [A] }),
          ]),
        ).toStrictEqual({
          "test/echo": { _tag: "On" },
          "test/a": failed("Service not found: @pico/plugin-api/Actions"),
          "test/b": failed("Service not found: @pico/plugin-api/Sessions"),
          "test/c": { _tag: "Off", reason: { _tag: "Requires", plugins: ["test/a"] } },
        });
        expect(yield* Ref.get(log)).toStrictEqual([]);
      }),
  );

  it.effect("logs one warning per Off plugin, naming the plugin and its reason", () =>
    Effect.gen(function* () {
      const log = yield* Ref.make<ReadonlyArray<string>>([]);
      const { warnings, effect } = warned(statuses(chain(log)));
      yield* effect;
      expect(warnings).toStrictEqual([
        ["test/c is off: its setup failed: the config server is unreachable"],
        ["test/b is off: it requires test/c, which is not on"],
        ["test/d is off: its setup failed: the cache is corrupt"],
        ["test/a is off: it requires test/b and test/d, which are not on"],
      ]);
    }),
  );
});
