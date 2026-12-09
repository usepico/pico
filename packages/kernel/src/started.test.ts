import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Logger from "effect/Logger";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as Kernel from "@pico/kernel";
import {
  Action,
  Hook,
  type HandlerOptions,
  Hooks,
  KernelApi,
  Plugin,
  PluginName,
} from "@pico/kernel-api";
import { booted, off, on, settle, statusesIn, statusesOf } from "../test/boot.ts";
import { entry, type Lines, requiring, traced } from "../test/plugins.ts";

const A = Plugin.api("test/a", {});
const B = Plugin.api("test/b", {});
const C = Plugin.api("test/c", {});
const D = Plugin.api("test/d", {});
const E = Plugin.api("test/e", {});

const at = (name: string): readonly [PluginName] => [PluginName.make(name)];

const started = (lines: Lines, api: { readonly name: string }, options: HandlerOptions = {}) =>
  traced(lines, api.name, { started: options });

const warnings = (logs: Lines) =>
  Logger.layer([
    Logger.make<unknown, void>(({ logLevel, message }) => {
      if (logLevel === "Warn") logs.push(String(Array.isArray(message) ? message[0] : message));
    }),
  ]);

describe("pico/kernel/started", () => {
  it.effect(
    'runs once after every setup returned, its handlers by plugin name, before: "*" first, after: "*" last, and before or after the plugins they name',
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const Twice = Plugin.api("test/twice", {});
        const twice = Plugin.define(Twice, {
          setup: () =>
            Effect.gen(function* () {
              yield* Hooks.on(KernelApi.hooks.started, () =>
                Effect.sync(() => lines.push("started test/twice first")),
              );
              yield* Hooks.on(KernelApi.hooks.started, () =>
                Effect.sync(() => lines.push("started test/twice second")),
              );
            }),
        });
        yield* statusesOf(
          [
            entry(Plugin.define(A, { setup: started(lines, A, { after: at("test/c") }) })),
            entry(twice),
            entry(Plugin.define(B, { setup: traced(lines, B.name, { started: {} }) })),
            entry(Plugin.define(C, { setup: traced(lines, C.name, { started: {} }) })),
            entry(Plugin.define(D, { setup: traced(lines, D.name, { started: { after: "*" } }) })),
            entry(Plugin.define(E, { setup: traced(lines, E.name, { started: { before: "*" } }) })),
          ],
          lines,
        );
        expect(lines.filter((line) => !line.startsWith("close"))).toStrictEqual([
          "step SetUp test/a",
          "setup test/a",
          "step SetUp test/b",
          "setup test/b",
          "step SetUp test/c",
          "setup test/c",
          "step SetUp test/d",
          "setup test/d",
          "step SetUp test/e",
          "setup test/e",
          "step SetUp test/twice",
          "step Started",
          "started test/e",
          "started test/b",
          "started test/c",
          "started test/a",
          "started test/twice first",
          "started test/twice second",
          "started test/d",
        ]);
      }),
  );

  it.effect(
    "skips a handler that fails, throws, or runs past its timeout, 10 seconds unless it sets one, logs it, and runs the rest",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const logs: Lines = [];
        const handler =
          (name: string, run: Effect.Effect<void, string>, options: HandlerOptions = {}) =>
          () =>
            Hooks.on(
              KernelApi.hooks.started,
              () =>
                Effect.andThen(
                  run,
                  Effect.sync(() => lines.push(`started ${name}`)),
                ),
              options,
            );
        const fiber = yield* Effect.forkChild(
          statusesOf([
            entry(Plugin.define(A, { setup: handler(A.name, Effect.fail("the disk is full")) })),
            entry(Plugin.define(B, { setup: handler(B.name, Effect.sleep("11 seconds")) })),
            entry(
              Plugin.define(C, {
                setup: handler(C.name, Effect.sleep("2 seconds"), {
                  timeout: Duration.seconds(1),
                }),
              }),
            ),
            entry(Plugin.define(D, { setup: traced(lines, D.name, { started: {} }) })),
            entry(
              Plugin.define(E, {
                setup: () =>
                  Hooks.on(KernelApi.hooks.started, (): Effect.Effect<void> => {
                    throw new Error("the handler throws before it returns an effect");
                  }),
              }),
            ),
          ]).pipe(Effect.provide(warnings(logs))),
        );
        const skip = (plugin: string) =>
          `the pico/kernel/started handler of ${plugin} failed; the hook goes on without it`;
        const after = (duration: Duration.Input) =>
          Effect.andThen(TestClock.adjust(duration), settle);
        yield* settle;
        expect(logs).toStrictEqual([skip(A.name)]);
        yield* after("9999 millis");
        expect(logs).toStrictEqual([skip(A.name)]);
        yield* after("1 milli");
        expect(logs).toStrictEqual([skip(A.name), skip(B.name)]);
        yield* after("999 millis");
        expect(logs).toStrictEqual([skip(A.name), skip(B.name)]);
        yield* after("1 milli");
        expect(logs).toStrictEqual([skip(A.name), skip(B.name), skip(C.name), skip(E.name)]);
        expect(lines).toStrictEqual(["setup test/d", "started test/d", "close test/d"]);
        expect(fiber.pollUnsafe()?._tag).toBe("Success");
      }).pipe(Effect.ensuring(TestClock.adjust("1 minute"))),
  );

  it.effect(
    "goes on past a handler that ignores interruption once its timeout ends, and shutdown waits for that handler",
    () => {
      const release = Deferred.makeUnsafe<void>();
      return Effect.gen(function* () {
        const lines: Lines = [];
        const logs: Lines = [];
        const reached = yield* Deferred.make<void>();
        const stuck = () =>
          Effect.andThen(
            traced(lines, A.name)(),
            Hooks.on(KernelApi.hooks.started, () =>
              Effect.uninterruptible(
                Deferred.succeed(reached, undefined).pipe(
                  Effect.andThen(Deferred.await(release)),
                  Effect.andThen(Effect.sync(() => lines.push("started test/a returned"))),
                ),
              ),
            ),
          );
        const fiber = yield* Effect.forkChild(
          Effect.scoped(
            Effect.andThen(
              booted([
                entry(Plugin.define(A, { setup: stuck })),
                entry(Plugin.define(B, { setup: started(lines, B) })),
              ]),
              Effect.sync(() => lines.push("booted")),
            ),
          ).pipe(
            Effect.andThen(Effect.sync(() => lines.push("shut down"))),
            Effect.provide(warnings(logs)),
          ),
        );
        yield* Deferred.await(reached);
        yield* TestClock.adjust("9999 millis");
        yield* settle;
        expect(lines).toStrictEqual(["setup test/a", "setup test/b"]);
        yield* TestClock.adjust("1 milli");
        yield* settle;
        expect(lines).toStrictEqual([
          "setup test/a",
          "setup test/b",
          "started test/b",
          "booted",
          "close test/b",
          "close test/a",
        ]);
        yield* Deferred.succeed(release, undefined);
        yield* Fiber.join(fiber);
        expect(lines.slice(-2)).toStrictEqual(["started test/a returned", "shut down"]);
        expect(logs).toStrictEqual([
          "the pico/kernel/started handler of test/a failed; the hook goes on without it",
        ]);
      }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)));
    },
  );

  it.effect("stops the running handler and runs no later one when the boot is interrupted", () => {
    const release = Deferred.makeUnsafe<void>();
    return Effect.gen(function* () {
      const lines: Lines = [];
      const reached = yield* Deferred.make<void>();
      const waiting = () =>
        Effect.andThen(
          traced(lines, A.name)(),
          Hooks.on(KernelApi.hooks.started, () =>
            Deferred.succeed(reached, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.onInterrupt(() => Effect.sync(() => lines.push("started test/a interrupted"))),
            ),
          ),
        );
      const fiber = yield* Effect.forkChild(
        statusesOf([
          entry(Plugin.define(A, { setup: waiting })),
          entry(Plugin.define(B, { setup: started(lines, B) })),
        ]),
      );
      yield* Deferred.await(reached);
      yield* Effect.forkChild(Fiber.interrupt(fiber));
      yield* settle;
      expect(lines).toStrictEqual([
        "setup test/a",
        "setup test/b",
        "started test/a interrupted",
        "close test/b",
        "close test/a",
      ]);
    }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)));
  });
  it.effect("stops a handler that interrupts the boot as the handler starts", () => {
    const release = Deferred.makeUnsafe<void>();
    return Effect.gen(function* () {
      const lines: Lines = [];
      const boot: Array<Fiber.Fiber<unknown, unknown>> = [];
      const interrupting = () =>
        Effect.andThen(
          traced(lines, A.name)(),
          Hooks.on(KernelApi.hooks.started, () =>
            Effect.sync(() => boot.forEach((fiber) => fiber.interruptUnsafe())).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.onInterrupt(() => Effect.sync(() => lines.push("started test/a interrupted"))),
            ),
          ),
        );
      const fiber = yield* Effect.forkChild(
        statusesOf([
          entry(Plugin.define(A, { setup: interrupting })),
          entry(Plugin.define(B, { setup: started(lines, B) })),
        ]),
      );
      boot.push(fiber);
      yield* settle;
      expect(lines).toStrictEqual([
        "setup test/a",
        "setup test/b",
        "started test/a interrupted",
        "close test/b",
        "close test/a",
      ]);
      expect(fiber.pollUnsafe()?._tag).toBe("Failure");
    }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)));
  });
});

describe("hook order", () => {
  const Todo = Plugin.api("test/todo", {
    actions: {
      add: Action.command({ description: "Add a todo.", output: Schema.Struct({}) }),
    },
    hooks: {
      "before-add": Hook.define({
        description: "Runs before a todo is added.",
        value: Schema.String,
      }),
    },
  });

  it.effect(
    "turns off after every setup every plugin whose handlers order each other in a cycle on any hook, and the plugins that require them, stops them in reverse setup order and drops their actions and handlers",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const todo = Plugin.define(Todo, {
          setup: () =>
            Effect.as(started(lines, Todo, { before: at("test/a") })(), {
              add: { run: () => Effect.succeed({}) },
            }),
        });
        const K = Plugin.api("test/k", {});
        const k = Plugin.define(K, {
          setup: () =>
            Effect.andThen(
              started(lines, K)(),
              Hooks.on(KernelApi.hooks.started, Effect.succeed, { before: at("test/k") }),
            ),
        });
        const F = Plugin.api("test/f", {});
        const result = yield* Effect.scoped(
          Effect.map(
            booted(
              [
                entry(Plugin.define(A, { setup: started(lines, A, { before: at("test/b") }) })),
                entry(Plugin.define(B, { setup: started(lines, B, { before: at("test/todo") }) })),
                entry(todo),
                entry(requiring(k, B)),
                entry(requiring(Plugin.define(D, { setup: started(lines, D) }), B)),
                entry(Plugin.define(E, { setup: started(lines, E, { after: at("test/a") }) })),
                entry(Plugin.define(F, { setup: started(lines, F) })),
              ],
              lines,
            ),
            (context) => ({
              statuses: statusesIn(context),
              actions: [...Context.get(context, Kernel.ActionTable).keys()],
            }),
          ),
        );
        const cycle = (...plugins: ReadonlyArray<string>) =>
          off({
            _tag: "HookOrder",
            hook: "pico/kernel/started",
            conflict: "cycle",
            plugins: plugins.map((plugin) => PluginName.make(plugin)),
          });
        expect(result).toStrictEqual({
          statuses: [
            [A.name, cycle("test/b", "test/todo")],
            [B.name, cycle("test/a", "test/todo")],
            [Todo.name, cycle("test/a", "test/b")],
            [K.name, cycle()],
            [D.name, off({ _tag: "Requires", plugins: at("test/b") })],
            [E.name, on],
            [F.name, on],
          ],
          actions: [],
        });
        expect(lines).toStrictEqual([
          "step SetUp test/a",
          "setup test/a",
          "step SetUp test/b",
          "setup test/b",
          "step SetUp test/d",
          "setup test/d",
          "step SetUp test/e",
          "setup test/e",
          "step SetUp test/f",
          "setup test/f",
          "step SetUp test/k",
          "setup test/k",
          "step SetUp test/todo",
          "setup test/todo",
          "step Stop test/todo",
          "close test/todo",
          "step Stop test/k",
          "close test/k",
          "step Stop test/d",
          "close test/d",
          "step Stop test/b",
          "close test/b",
          "step Stop test/a",
          "close test/a",
          "step Started",
          "started test/e",
          "started test/f",
          "close test/f",
          "close test/e",
        ]);
      }),
  );

  it.effect(
    'turns off every plugin in an order that before: "*" or after: "*" contradicts, and the plugins that require them, keeping for each plugin the first conflict it is in',
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const P = Plugin.api("test/p", {});
        const Q = Plugin.api("test/q", {});
        const R = Plugin.api("test/r", {});
        const S = Plugin.api("test/s", {});
        const T = Plugin.api("test/t", {});
        const U = Plugin.api("test/u", {});
        const V = Plugin.api("test/v", {});
        const t = Plugin.define(T, {
          setup: () =>
            Effect.andThen(
              started(lines, T, { before: "*", after: "*" })(),
              Hooks.on(KernelApi.hooks.started, Effect.succeed, { before: at("test/u") }),
            ),
        });
        const statuses = yield* statusesOf(
          [
            entry(
              Plugin.define(P, {
                setup: started(lines, P, { after: "*", before: [Q.name, S.name] }),
              }),
            ),
            entry(Plugin.define(Q, { setup: started(lines, Q) })),
            entry(requiring(Plugin.define(R, { setup: started(lines, R) }), Q)),
            entry(Plugin.define(S, { setup: started(lines, S) })),
            entry(t),
            entry(Plugin.define(U, { setup: started(lines, U, { before: at("test/t") }) })),
            entry(Plugin.define(V, { setup: started(lines, V) })),
          ],
          lines,
        );
        const conflict = (kind: "cycle" | "wildcard", ...plugins: ReadonlyArray<string>) =>
          off({
            _tag: "HookOrder",
            hook: "pico/kernel/started",
            conflict: kind,
            plugins: plugins.map((plugin) => PluginName.make(plugin)),
          });
        expect(statuses).toStrictEqual([
          [P.name, conflict("wildcard", "test/q")],
          [Q.name, conflict("wildcard", "test/p")],
          [R.name, off({ _tag: "Requires", plugins: at("test/q") })],
          [S.name, conflict("wildcard", "test/p")],
          [T.name, conflict("wildcard")],
          [U.name, conflict("wildcard", "test/t")],
          [V.name, on],
        ]);
        expect(lines.filter((line) => !line.startsWith("setup"))).toStrictEqual([
          "step SetUp test/p",
          "step SetUp test/q",
          "step SetUp test/r",
          "step SetUp test/s",
          "step SetUp test/t",
          "step SetUp test/u",
          "step SetUp test/v",
          "step Stop test/u",
          "close test/u",
          "step Stop test/t",
          "close test/t",
          "step Stop test/s",
          "close test/s",
          "step Stop test/r",
          "close test/r",
          "step Stop test/q",
          "close test/q",
          "step Stop test/p",
          "close test/p",
          "step Started",
          "started test/v",
          "close test/v",
        ]);
      }),
  );

  it.effect(
    "gives a plugin it stops 1 minute to close, then goes on, and shutdown waits for it",
    () => {
      const release = Deferred.makeUnsafe<void>();
      return Effect.gen(function* () {
        const lines: Lines = [];
        const logs: Lines = [];
        const closing = yield* Deferred.make<void>();
        const slow = Plugin.define(B, {
          setup: () =>
            Effect.andThen(
              started(lines, B, { before: "*", after: "*" })(),
              Effect.addFinalizer(() =>
                Deferred.succeed(closing, undefined).pipe(
                  Effect.andThen(Deferred.await(release)),
                  Effect.andThen(Effect.sync(() => lines.push("closed test/b"))),
                ),
              ),
            ),
        });
        const fiber = yield* Effect.forkChild(
          Effect.scoped(
            Effect.andThen(
              booted([entry(Plugin.define(A, { setup: started(lines, A) })), entry(slow)]),
              Effect.sync(() => lines.push("booted")),
            ),
          ).pipe(
            Effect.andThen(Effect.sync(() => lines.push("shut down"))),
            Effect.provide(warnings(logs)),
          ),
        );
        yield* Deferred.await(closing);
        yield* TestClock.adjust("59 seconds");
        expect(lines).toStrictEqual(["setup test/a", "setup test/b"]);
        yield* TestClock.adjust("1 second");
        yield* settle;
        expect(lines).toStrictEqual([
          "setup test/a",
          "setup test/b",
          "started test/a",
          "booted",
          "close test/a",
        ]);
        yield* Deferred.succeed(release, undefined);
        yield* Fiber.join(fiber);
        expect(lines.slice(-3)).toStrictEqual(["closed test/b", "close test/b", "shut down"]);
        expect(logs).toContain(
          "the cleanup of test/b still runs after 1m; the boot goes on without waiting for it",
        );
      }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)));
    },
  );
});

describe("Hooks", () => {
  it.effect(
    "is a defect when a plugin registers a handler outside its setup, or runs a hook of pico/kernel or, until it is built, of a plugin",
    () =>
      Effect.gen(function* () {
        const defects: Lines = [];
        const defect = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          Effect.flatMap(Effect.exit(effect), (exit) =>
            Effect.sync(() =>
              defects.push(
                Exit.isFailure(exit) && Cause.hasDies(exit.cause)
                  ? String((Cause.squash(exit.cause) as Error).message)
                  : "no defect",
              ),
            ),
          );
        const Hooked = Plugin.api("test/hooked", {
          hooks: { ping: Hook.define({ description: "Pings.", value: Schema.String }) },
        });
        const plugin = Plugin.define(Hooked, {
          setup: () =>
            Effect.gen(function* () {
              yield* defect(Hooks.run(KernelApi.hooks.started, undefined));
              yield* defect(Hooks.run(Hooked.hooks.ping, "hi"));
              yield* Hooks.on(KernelApi.hooks.started, () =>
                defect(Hooks.on(Hooked.hooks.ping, Effect.succeed)),
              );
            }),
        });
        expect(yield* statusesOf([entry(plugin)])).toStrictEqual([[Hooked.name, on]]);
        expect(defects).toStrictEqual([
          "test/hooked ran the hook pico/kernel/started; only the kernel runs the hooks of pico/kernel",
          "test/hooked ran the hook test/hooked/ping, but running a plugin-defined hook is not built yet",
          "test/hooked registered a test/hooked/ping handler outside its setup; register hook handlers in setup",
        ]);
      }),
  );
});
