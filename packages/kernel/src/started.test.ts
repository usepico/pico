import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { Hook, type HandlerOptions, Hooks, KernelApi, Plugin } from "@usepico/kernel-api";
import { booted, off, on, settle, statusesOf } from "../test/boot.ts";
import { entry, type Lines, started, traced } from "../test/plugins.ts";
import { warnings } from "../test/warnings.ts";

const A = Plugin.api("test/a", {});
const B = Plugin.api("test/b", {});
const C = Plugin.api("test/c", {});
const D = Plugin.api("test/d", {});
const E = Plugin.api("test/e", {});

describe("pico/kernel/started", () => {
  it.effect(
    "runs once after every setup returned, its handlers by stage, then by plugin name, then in the order one plugin registered them",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const Twice = Plugin.api("test/twice", {});
        const twice = Plugin.define(Twice, {
          setup: () =>
            Effect.gen(function* () {
              yield* Hooks.on(
                KernelApi.hooks.started,
                () => Effect.sync(() => lines.push("started test/twice first")),
                { stage: "extend" },
              );
              yield* Hooks.on(
                KernelApi.hooks.started,
                () => Effect.sync(() => lines.push("started test/twice second")),
                { stage: "extend" },
              );
            }),
        });
        yield* statusesOf(
          [
            entry(Plugin.define(A, { setup: started(lines, A, { stage: "check" }) })),
            entry(twice),
            entry(Plugin.define(B, { setup: started(lines, B, { stage: "extend" }) })),
            entry(Plugin.define(C, { setup: started(lines, C, { stage: "filter" }) })),
            entry(Plugin.define(D, { setup: started(lines, D, { stage: "extend" }) })),
            entry(Plugin.define(E, { setup: started(lines, E, { stage: "init" }) })),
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
          "started test/d",
          "started test/twice first",
          "started test/twice second",
          "started test/c",
          "started test/a",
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
          (
            name: string,
            run: Effect.Effect<void, string>,
            options: HandlerOptions = { stage: "extend" },
          ) =>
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
                  stage: "extend",
                  timeout: Duration.seconds(1),
                }),
              }),
            ),
            entry(
              Plugin.define(D, { setup: traced(lines, D.name, { started: { stage: "extend" } }) }),
            ),
            entry(
              Plugin.define(E, {
                setup: () =>
                  Hooks.on(
                    KernelApi.hooks.started,
                    (): Effect.Effect<void> => {
                      throw new Error("the handler throws before it returns an effect");
                    },
                    { stage: "extend" },
                  ),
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
      }).pipe(Effect.ensuring(TestClock.adjust("20 seconds"))),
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
            Hooks.on(
              KernelApi.hooks.started,
              () =>
                Effect.uninterruptible(
                  Deferred.succeed(reached, undefined).pipe(
                    Effect.andThen(Deferred.await(release)),
                    Effect.andThen(Effect.sync(() => lines.push("started test/a returned"))),
                  ),
                ),
              { stage: "extend" },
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
          Hooks.on(
            KernelApi.hooks.started,
            () =>
              Deferred.succeed(reached, undefined).pipe(
                Effect.andThen(Deferred.await(release)),
                Effect.onInterrupt(() =>
                  Effect.sync(() => lines.push("started test/a interrupted")),
                ),
              ),
            { stage: "extend" },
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
          Hooks.on(
            KernelApi.hooks.started,
            () =>
              Effect.sync(() => boot.forEach((fiber) => fiber.interruptUnsafe())).pipe(
                Effect.andThen(Deferred.await(release)),
                Effect.onInterrupt(() =>
                  Effect.sync(() => lines.push("started test/a interrupted")),
                ),
              ),
            { stage: "extend" },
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
describe("Hooks", () => {
  it.effect(
    "is a defect when a plugin registers a handler outside its setup, or runs a hook of pico/kernel, of another plugin, that the API it runs with lacks, or before every plugin was set up",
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
          hooks: {
            ping: Hook.define({ description: "Pings.", value: Schema.String, onFailure: "skip" }),
          },
        });
        const Other = Plugin.api("test/other", {
          hooks: {
            ping: Hook.define({ description: "Pings.", value: Schema.String, onFailure: "skip" }),
          },
        });
        const Drifted = Plugin.api("test/hooked", {
          hooks: {
            pong: Hook.define({ description: "Pongs.", value: Schema.String, onFailure: "skip" }),
          },
        });
        const Early = Plugin.api("test/early", {
          hooks: {
            ping: Hook.define({ description: "Pings.", value: Schema.String, onFailure: "skip" }),
          },
        });
        const early = Plugin.define(Early, {
          setup: () =>
            Effect.gen(function* () {
              yield* Hooks.on(Early.hooks.ping, (text) => Effect.succeed(`${text} back`), {
                stage: "extend",
              });
              yield* Hooks.run(Early.hooks.ping, "hi");
            }),
        });
        const tooEarly = (plugin: string) =>
          `${plugin} ran the hook ${plugin}/ping before every plugin was set up, while its handlers are not known yet; run hooks from a handler, or from work a pico/kernel/started handler starts`;
        const plugin = Plugin.define(Hooked, {
          setup: () =>
            Effect.gen(function* () {
              yield* defect(Hooks.run(KernelApi.hooks.started, undefined));
              yield* defect(Hooks.run(Other.hooks.ping, "hi"));
              yield* defect(Hooks.run(Drifted.hooks.pong, "hi"));
              yield* defect(Hooks.run(Hooked.hooks.ping, "hi"));
              yield* Hooks.on(
                KernelApi.hooks.started,
                () => defect(Hooks.on(Hooked.hooks.ping, Effect.succeed, { stage: "extend" })),
                { stage: "extend" },
              );
            }),
        });
        expect(yield* statusesOf([entry(plugin), entry(early)])).toStrictEqual([
          [Hooked.name, on],
          [Early.name, off({ _tag: "SetupFailed", message: tooEarly(Early.name) })],
        ]);
        expect(defects).toStrictEqual([
          "test/hooked ran the hook pico/kernel/started; only the kernel runs the hooks of pico/kernel",
          "test/hooked ran the hook test/other/ping; only test/other runs the hooks of test/other",
          "test/hooked ran the hook test/hooked/pong, but the API test/hooked runs with defines no such hook",
          tooEarly(Hooked.name),
          "test/hooked registered a test/hooked/ping handler outside its setup; register hook handlers in setup",
        ]);
      }),
  );
});
