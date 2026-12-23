import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { Action, CallStop, Kernel, KernelApi, Plugin, type Uses } from "@usepico/kernel-api";
import { booted, settle } from "../../test/boot.ts";
import { DriverApi, forkOnStart } from "../../test/drive.ts";
import { entry, type Lines } from "../../test/plugins.ts";

const NestApi = Plugin.api("test/nest", {
  actions: {
    outer: Action.command({
      description: "Call inner and wait for it.",
      timeout: Duration.seconds(60),
      output: Schema.String,
    }),
    inner: Action.command({
      description: "Run until interrupted.",
      timeout: Duration.seconds(60),
      output: Schema.String,
    }),
    stream: Action.query({
      description: "Never finish setting up the stream.",
      stream: true,
      output: Schema.String,
    }),
    brief: Action.command({
      description: "Run until interrupted, with a timeout of 2 seconds.",
      timeout: Duration.seconds(2),
      output: Schema.String,
    }),
  },
});

const nest = (lines: Lines, entered: Deferred.Deferred<void>) => {
  const held = <R>(name: string, run: Effect.Effect<unknown, never, R>) =>
    Effect.andThen(run, Effect.never).pipe(
      Effect.onInterrupt(() =>
        Effect.flatMap(CallStop.reason, (reason) =>
          Effect.sync(() => lines.push(`${name} ${reason}`)),
        ),
      ),
    );
  return Plugin.define(NestApi, {
    requires: [KernelApi],
    setup: () =>
      Effect.succeed({
        outer: {
          run: () =>
            Effect.flatMap(CallStop.reason, (before) =>
              held(`outer (${before} while running)`, Kernel.call(NestApi.actions.inner.name, {})),
            ),
        },
        inner: { run: () => held("inner", Deferred.succeed(entered, undefined)) },
        brief: { run: () => held("brief", Deferred.succeed(entered, undefined)) },
        stream: { run: () => held("stream", Deferred.succeed(entered, undefined)) },
      }),
  });
};

const subscribed = Effect.scoped(
  Effect.flatMap(Kernel.subscribe(NestApi.actions.stream.name, {}), Stream.runDrain),
);

// Boots test/nest and a driver that runs `calling` in a fiber the test can interrupt, and waits
// until the innermost handler runs.
const nested = (calling: Effect.Effect<unknown, unknown, Kernel | Uses<typeof KernelApi.name>>) =>
  Effect.gen(function* () {
    const lines: Lines = [];
    const entered = yield* Deferred.make<void>();
    const forked = yield* Deferred.make<Fiber.Fiber<unknown, unknown>>();
    const driver = Plugin.define(DriverApi, {
      requires: [KernelApi],
      setup: forkOnStart(
        Effect.flatMap(Effect.forkDetach(calling), (fiber) => Deferred.succeed(forked, fiber)),
      ),
    });
    const scope = yield* Scope.make();
    yield* Scope.provide(booted([entry(nest(lines, entered)), entry(driver)]), scope);
    yield* Deferred.await(entered);
    return { lines, scope, caller: yield* Deferred.await(forked) };
  });

describe("why a call was stopped", () => {
  it.effect(
    "a handler and the call it made both read shutdown when the kernel shuts down, and undefined while they run",
    () =>
      Effect.gen(function* () {
        const { lines, scope } = yield* nested(Kernel.call(NestApi.actions.outer.name, {}));
        yield* Scope.close(scope, Exit.void);
        expect(lines.toSorted()).toStrictEqual([
          "inner shutdown",
          "outer (undefined while running) shutdown",
        ]);
      }),
  );

  it.effect(
    "a handler reads caller when its caller is interrupted, and the call it made reads caller or parent, never shutdown",
    () =>
      Effect.gen(function* () {
        const { lines, scope, caller } = yield* nested(Kernel.call(NestApi.actions.outer.name, {}));
        yield* Fiber.interrupt(caller);
        yield* settle;
        expect(lines).toContain("outer (undefined while running) caller");
        expect(lines.filter((line) => line.startsWith("inner "))).toSatisfy(
          (inner: Lines) =>
            inner.length === 1 && ["inner caller", "inner parent"].includes(inner[0] ?? ""),
        );
        yield* Scope.close(scope, Exit.void);
        expect(lines).toHaveLength(2);
      }),
  );

  it.effect("a handler reads timeout when its call runs past its timeout", () =>
    Effect.gen(function* () {
      const { lines, scope } = yield* nested(Kernel.call(NestApi.actions.brief.name, {}));
      yield* TestClock.adjust("2 seconds");
      yield* settle;
      expect(lines).toStrictEqual(["brief timeout"]);
      yield* Scope.close(scope, Exit.void);
    }),
  );

  it.effect("a stream's setup reads shutdown when the kernel shuts down", () =>
    Effect.gen(function* () {
      const { lines, scope } = yield* nested(subscribed);
      yield* Scope.close(scope, Exit.void);
      expect(lines).toStrictEqual(["stream shutdown"]);
    }),
  );

  it.effect("a stream's setup reads caller when its subscriber is interrupted", () =>
    Effect.gen(function* () {
      const { lines, scope, caller } = yield* nested(subscribed);
      yield* Fiber.interrupt(caller);
      yield* settle;
      expect(lines).toStrictEqual(["stream caller"]);
      yield* Scope.close(scope, Exit.void);
    }),
  );
});
