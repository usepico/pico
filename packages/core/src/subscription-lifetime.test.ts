import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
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
  },
});

interface Gauge {
  readonly log: Array<string>;
  readonly stopping: Deferred.Deferred<void>;
  readonly release: Deferred.Deferred<void>;
}

const gauge = Effect.all({
  log: Effect.sync((): Array<string> => []),
  stopping: Deferred.make<void>(),
  release: Deferred.make<void>(),
});

const meter = ({ log, stopping, release }: Gauge) =>
  Plugin.define(Meter, {
    setup: () =>
      Effect.as(
        Effect.addFinalizer(() => Effect.sync(() => log.push("plugin closed"))),
        {
          readings: {
            run: () =>
              Stream.fromEffectRepeat(
                Effect.sync(() => {
                  log.push(`pull ${log.length + 1}`);
                  return { n: log.length };
                }),
              ).pipe(
                Stream.ensuring(
                  Effect.sync(() => log.push("handler stopping")).pipe(
                    Effect.andThen(Deferred.succeed(stopping, undefined)),
                    Effect.andThen(Deferred.await(release)),
                    Effect.andThen(Effect.sync(() => log.push("handler stopped"))),
                  ),
                ),
              ),
          },
        },
      ),
  });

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
  it.effect("pulls the handler only when the consumer pulls, never ahead of it", () =>
    Effect.gen(function* () {
      const opened = yield* gauge;
      yield* Deferred.succeed(opened.release, undefined);
      const client = yield* running(opened);
      const pull = yield* Stream.toPull(client.subscribe("meter_readings", {}));
      expect(yield* pull).toStrictEqual([{ n: 1 }]);
      // A fiber that pulls ahead resumes through the scheduler, so it runs before this one resumes.
      yield* Effect.yieldNow;
      expect(opened.log).toStrictEqual(["pull 1"]);
      expect(yield* pull).toStrictEqual([{ n: 2 }]);
      yield* Effect.yieldNow;
      expect(opened.log).toStrictEqual(["pull 1", "pull 2"]);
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
