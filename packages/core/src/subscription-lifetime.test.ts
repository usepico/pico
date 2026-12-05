import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Scheduler from "effect/Scheduler";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Supervisor from "effect/Supervisor";
import * as Core from "@pico/core";
import { Action, Plugin } from "@pico/plugin-api";
import { probe } from "../test/probe.ts";

const Meter = Plugin.api("test/meter", {
  actions: {
    readings: Action.query({
      description: "Numbered readings, one per pull, that never end.",
      stream: true,
      output: Schema.Struct({ n: Schema.Int }),
    }),
    held: Action.query({
      description: "Readings 1 and 2, where reading 1 waits until the gauge opens.",
      stream: true,
      output: Schema.Struct({ n: Schema.Int }),
    }),
  },
});

interface Gauge {
  readonly log: Array<string>;
  readonly stopping: Deferred.Deferred<void>;
  readonly release: Deferred.Deferred<void>;
  readonly holding: Deferred.Deferred<void>;
  readonly open: Deferred.Deferred<void>;
}

const gauge = Effect.all({
  log: Effect.sync((): Array<string> => []),
  stopping: Deferred.make<void>(),
  release: Deferred.make<void>(),
  holding: Deferred.make<void>(),
  open: Deferred.make<void>(),
});

const yieldsPerReading = 20;

const reading = (log: Array<string>) =>
  Effect.gen(function* () {
    for (let i = 0; i < yieldsPerReading; i++) yield* Effect.yieldNow;
    log.push(`pull ${log.length + 1}`);
    return { n: log.length };
  });

const meter = ({ log, stopping, release, holding, open }: Gauge) =>
  Plugin.define(Meter, {
    setup: () =>
      Effect.as(
        Effect.addFinalizer(() => Effect.sync(() => log.push("plugin closed"))),
        {
          readings: {
            run: () =>
              Stream.fromEffectRepeat(reading(log)).pipe(
                Stream.ensuring(
                  Effect.sync(() => log.push("handler stopping")).pipe(
                    Effect.andThen(Deferred.succeed(stopping, undefined)),
                    Effect.andThen(Deferred.await(release)),
                    Effect.andThen(Effect.sync(() => log.push("handler stopped"))),
                  ),
                ),
              ),
          },
          held: {
            run: () =>
              Stream.concat(
                Stream.fromEffect(
                  Deferred.succeed(holding, undefined).pipe(
                    Effect.andThen(Deferred.await(open)),
                    Effect.as({ n: 1 }),
                  ),
                ),
                Stream.make({ n: 2 }),
              ),
          },
        },
      ),
  });

const drainable = () => {
  const base = new Scheduler.MixedScheduler();
  const dispatcher = base.makeDispatcher();
  const scheduler: Scheduler.Scheduler = {
    executionMode: "async",
    shouldYield: (fiber) => base.shouldYield(fiber),
    makeDispatcher: () => dispatcher,
  };
  // flush cannot reach the rest of a batch it is called from, so resume on an empty stack first.
  const drained = Effect.andThen(
    Effect.promise(() => Promise.resolve()),
    Effect.sync(() => dispatcher.flush()),
  );
  return { scheduler, drained };
};

const started = (opened: Gauge) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    const core = yield* Layer.buildWithScope(probe({ plugins: [meter(opened)] }), scope);
    return { scope, client: Context.get(core, Core.Client) };
  });

const running = (opened: Gauge) =>
  Effect.map(Layer.build(probe({ plugins: [meter(opened)] })), (core) =>
    Context.get(core, Core.Client),
  );

describe("Core.Client subscribe", () => {
  it.effect("pulls the handler only when the consumer pulls, never ahead of it", () => {
    const { scheduler, drained } = drainable();
    return Effect.gen(function* () {
      const opened = yield* gauge;
      yield* Deferred.succeed(opened.release, undefined);
      const client = yield* running(opened);
      const pull = yield* Stream.toPull(client.subscribe("meter_readings", {}));
      expect(yield* pull).toStrictEqual([{ n: 1 }]);
      yield* drained;
      expect(opened.log).toStrictEqual(["pull 1"]);
      expect(yield* pull).toStrictEqual([{ n: 2 }]);
      yield* drained;
      expect(opened.log).toStrictEqual(["pull 1", "pull 2"]);
    }).pipe(Effect.scoped, Effect.provideService(Scheduler.Scheduler, scheduler));
  });

  it.effect(
    "gives the pull after an interrupted pull the item the interrupted pull was waiting for",
    () =>
      Effect.gen(function* () {
        const opened = yield* gauge;
        const client = yield* running(opened);
        const pull = yield* Stream.toPull(client.subscribe("meter_held", {}));
        const interrupted = yield* Effect.forkChild(pull);
        yield* Deferred.await(opened.holding);
        yield* Fiber.interrupt(interrupted);
        yield* Deferred.succeed(opened.open, undefined);
        expect(yield* pull).toStrictEqual([{ n: 1 }]);
        expect(yield* pull).toStrictEqual([{ n: 2 }]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stops a subscription whose consumer is interrupted while it opens, before the consumer ends",
    () =>
      Effect.gen(function* () {
        const client = yield* running(yield* gauge);
        let consumer: Fiber.Fiber<unknown, unknown> | undefined;
        const forked: Array<Fiber.Fiber<unknown, unknown>> = [];
        consumer = yield* Effect.forkChild(
          Stream.runDrain(client.subscribe("meter_readings", {})).pipe(
            // No rule or handler runs before the first pull, so the consumer's fork is the hook left.
            // @effect-diagnostics-next-line experimentalApiUsage:off
            Effect.provideService(Supervisor.Supervisor, {
              onStart: (fiber, parent) => {
                if (parent === undefined || parent !== consumer) return;
                forked.push(fiber);
                parent.interruptUnsafe();
              },
              onEnd: () => undefined,
              onBlock: () => undefined,
              onUnblock: () => undefined,
            }),
          ),
        );
        expect(Exit.hasInterrupts(yield* Fiber.await(consumer))).toBe(true);
        expect(forked.length).toBeGreaterThan(0);
        expect(forked.filter((fiber) => fiber.pollUnsafe() === undefined)).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stops at shutdown a subscription whose consumer is not pulling, and waits for the handler's finalizers before any plugin closes; the consumer's next pull gets an interrupt",
    () =>
      Effect.gen(function* () {
        const opened = yield* gauge;
        const { scope, client } = yield* started(opened);
        const pull = yield* Stream.toPull(client.subscribe("meter_readings", {}));
        expect(yield* pull).toStrictEqual([{ n: 1 }]);
        const shutdown = yield* Effect.forkChild(Scope.close(scope, Exit.void));
        yield* Deferred.await(opened.stopping);
        expect(opened.log).toStrictEqual(["pull 1", "handler stopping"]);
        yield* Deferred.succeed(opened.release, undefined);
        yield* Fiber.join(shutdown);
        expect(opened.log).toStrictEqual([
          "pull 1",
          "handler stopping",
          "handler stopped",
          "plugin closed",
        ]);
        expect(Exit.hasInterrupts(yield* Effect.exit(pull))).toBe(true);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "never starts the handler of a subscription that arrives once the core has shut down, and ends it with an interrupt",
    () =>
      Effect.gen(function* () {
        const opened = yield* gauge;
        const { scope, client } = yield* started(opened);
        yield* Scope.close(scope, Exit.void);
        const exit = yield* Effect.exit(
          Stream.runCollect(Stream.take(client.subscribe("meter_readings", {}), 1)),
        );
        expect(Exit.hasInterrupts(exit)).toBe(true);
        expect(opened.log).toStrictEqual(["plugin closed"]);
      }),
  );
});
