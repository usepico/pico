import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as References from "effect/References";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as Core from "@pico/core";
import { Action, Actions, type HandlerServices, Lifecycle, Plugin } from "@pico/plugin-api";
import { type CallView, Echo, echo, plugin, Seen, viewOf } from "../test/plugins.ts";
import { probe } from "../test/probe.ts";

const A = Plugin.api("test/a", {});
const B = Plugin.api("test/b", {});
const C = Plugin.api("test/c", {});
const D = Plugin.api("test/d", {});
const E = Plugin.api("test/e", {});

type Definition = Parameters<typeof Core.layer>[0]["plugins"][number]["definition"];
type Log = Ref.Ref<ReadonlyArray<string>>;
type Work = Effect.Effect<void, unknown, HandlerServices>;

const append = (log: Log, line: string) => Ref.update(log, (lines) => [...lines, line]);

const loaded = (plugins: ReadonlyArray<Definition>) =>
  Layer.build(
    Core.layer({
      database: ":memory:",
      plugins: plugins.map((definition) => ({ definition, settings: {} })),
    }),
  );

const Later = Plugin.api("test/later", {
  actions: {
    start: Action.command({
      description: "Record a work that calls hold, and return once hold runs.",
      input: Schema.Struct({}),
      output: Schema.Struct({}),
    }),
    hold: Action.query({
      description: "Wait until the test releases it, then return the call.",
      input: Schema.Struct({}),
      output: Seen.actions.seen.output,
    }),
  },
});

const later = (
  holding: Deferred.Deferred<void>,
  release: Deferred.Deferred<void>,
  result: Deferred.Deferred<CallView>,
) =>
  Plugin.define(Later, {
    setup: () =>
      Effect.gen(function* () {
        const lifecycle = yield* Lifecycle;
        return {
          start: {
            run: () =>
              lifecycle
                .afterStartup(
                  Effect.flatMap(Actions.call(Later.actions.hold, {}), (view) =>
                    Deferred.succeed(result, view),
                  ),
                )
                .pipe(Effect.andThen(Deferred.await(holding)), Effect.as({})),
          },
          hold: {
            run: (_input, call) =>
              Deferred.succeed(holding, undefined).pipe(
                Effect.andThen(Deferred.await(release)),
                Effect.as(viewOf(call)),
              ),
          },
        };
      }),
  });

const within = <A, E>(deferred: Deferred.Deferred<A, E>) =>
  Effect.gen(function* () {
    const waiting = yield* Effect.forkChild(
      Effect.timeoutOption(Deferred.await(deferred), "1 second"),
    );
    yield* TestClock.adjust("1 second");
    return yield* Fiber.join(waiting);
  });

describe("Lifecycle.afterStartup", () => {
  it.effect("runs its work after every setup returned, even when a later setup waits", () =>
    Effect.gen(function* () {
      const log = yield* Ref.make<ReadonlyArray<string>>([]);
      const waiting = yield* Deferred.make<void>();
      const gate = yield* Deferred.make<void>();
      const done = yield* Deferred.make<void>();
      const loading = yield* Effect.forkChild(
        Effect.scoped(
          Effect.gen(function* () {
            yield* loaded([
              Plugin.define(A, {
                setup: () =>
                  Effect.andThen(
                    append(log, "setup test/a"),
                    Lifecycle.afterStartup(
                      Effect.andThen(append(log, "work test/a"), Deferred.succeed(done, undefined)),
                    ),
                  ),
              }),
              Plugin.define(B, {
                setup: () =>
                  append(log, "setup test/b starts").pipe(
                    Effect.andThen(Deferred.succeed(waiting, undefined)),
                    Effect.andThen(Deferred.await(gate)),
                    Effect.andThen(append(log, "setup test/b returns")),
                  ),
              }),
            ]);
            return yield* within(done);
          }),
        ),
      );
      yield* Deferred.await(waiting);
      yield* Deferred.succeed(gate, undefined);
      expect(yield* Fiber.join(loading)).toStrictEqual(Option.some(undefined));
      expect(yield* Ref.get(log)).toStrictEqual([
        "setup test/a",
        "setup test/b starts",
        "setup test/b returns",
        "work test/a",
      ]);
    }),
  );

  it.effect("gives its work the plugin's handler services, so it can call a required action", () =>
    Effect.gen(function* () {
      const said = yield* Deferred.make<string>();
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* loaded([
            echo,
            Plugin.define(A, {
              requires: [Echo],
              setup: () =>
                Lifecycle.afterStartup(
                  Effect.flatMap(Actions.call(Echo.actions.echo, { text: "Hi" }), ({ text }) =>
                    Deferred.succeed(said, text),
                  ),
                ),
            }),
          ]);
          expect(yield* within(said)).toStrictEqual(Option.some("Hi"));
        }),
      );
    }),
  );

  it.effect(
    "logs a warning naming the plugin when its work fails or dies, not when it interrupts itself, and leaves the plugin On",
    () =>
      Effect.gen(function* () {
        const done = yield* Deferred.make<void>();
        const warnings: Array<unknown> = [];
        const collector = Logger.make<unknown, void>(({ logLevel, message, cause, fiber }) => {
          if (logLevel === "Warn")
            warnings.push({
              message,
              cause: Cause.prettyErrors(cause).map((error) => error.message),
              annotations: fiber.getRef(References.CurrentLogAnnotations),
            });
        });
        yield* Effect.scoped(
          Effect.gen(function* () {
            const context = yield* loaded([
              Plugin.define(A, {
                setup: () =>
                  Effect.all([
                    Lifecycle.afterStartup(Effect.fail("the feed is down")),
                    Lifecycle.afterStartup(Effect.die(new Error("the index is corrupt"))),
                    Lifecycle.afterStartup(Effect.interrupt),
                    Lifecycle.afterStartup(Deferred.succeed(done, undefined)),
                  ]),
              }),
            ]);
            yield* within(done);
            expect(Context.get(context, Core.PluginStatuses).get(A.id)).toStrictEqual({
              _tag: "On",
            });
          }),
        ).pipe(Effect.provide(Logger.layer([collector])));
        expect(warnings).toStrictEqual(
          ["the feed is down", "the index is corrupt"].map((failure) => ({
            message: ["an afterStartup work of test/a failed"],
            cause: [failure],
            annotations: { plugin: "test/a" },
          })),
        );
      }),
  );

  it.effect(
    "never runs the work of a plugin that ends Off, also through a Lifecycle it captured",
    () =>
      Effect.gen(function* () {
        const ran = yield* Ref.make<ReadonlyArray<string>>([]);
        const captured = yield* Deferred.make<Lifecycle["Service"]>();
        const control = yield* Deferred.make<Lifecycle["Service"]>();
        const later = yield* Deferred.make<void>();
        const mark = (id: string): Work => append(ran, id);
        const loading = yield* Effect.forkChild(
          Effect.scoped(
            Effect.gen(function* () {
              yield* loaded([
                Plugin.define(A, {
                  setup: () =>
                    Effect.andThen(
                      Lifecycle.afterStartup(mark("test/a")),
                      Effect.fail("the config server is unreachable"),
                    ),
                }),
                Plugin.define(B, {
                  setup: () => Effect.andThen(Lifecycle.afterStartup(mark("test/b")), Effect.never),
                }),
                Plugin.define(C, {
                  requires: [A],
                  setup: () => Lifecycle.afterStartup(mark("test/c")),
                }),
                Plugin.define(D, {
                  setup: () =>
                    Effect.gen(function* () {
                      yield* Deferred.succeed(captured, yield* Lifecycle);
                      return yield* Effect.fail("the cache is corrupt");
                    }),
                }),
                Plugin.define(E, {
                  setup: () =>
                    Effect.gen(function* () {
                      yield* Deferred.succeed(control, yield* Lifecycle);
                      yield* Lifecycle.afterStartup(mark("test/e"));
                    }),
                }),
              ]);
              yield* (yield* Deferred.await(captured)).afterStartup(mark("test/d"));
              yield* (yield* Deferred.await(control)).afterStartup(
                Deferred.succeed(later, undefined),
              );
              yield* Deferred.await(later);
            }),
          ),
        );
        yield* TestClock.adjust("1 minute");
        yield* Fiber.join(loading);
        expect(yield* Ref.get(ran)).toStrictEqual(["test/e"]);
      }),
  );

  it.effect(
    "runs at once a work recorded after startup through a Lifecycle an On plugin captured",
    () =>
      Effect.gen(function* () {
        const captured = yield* Deferred.make<Lifecycle["Service"]>();
        const done = yield* Deferred.make<void>();
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* loaded([
              Plugin.define(A, {
                setup: () =>
                  Effect.gen(function* () {
                    yield* Deferred.succeed(captured, yield* Lifecycle);
                  }),
              }),
            ]);
            yield* (yield* Deferred.await(captured)).afterStartup(
              Deferred.succeed(done, undefined),
            );
            expect(yield* within(done)).toStrictEqual(Option.some(undefined));
          }),
        );
      }),
  );

  it.effect(
    "starts a work recorded inside a handler as a call of its own, which that handler's return does not end",
    () =>
      Effect.gen(function* () {
        const holding = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const result = yield* Deferred.make<CallView>();
        const warnings: Array<unknown> = [];
        const collector = Logger.make<unknown, void>(({ logLevel, message }) => {
          if (logLevel === "Warn") warnings.push(message);
        });
        yield* Effect.gen(function* () {
          yield* Actions.call(Later.actions.start, {});
          yield* Deferred.succeed(release, undefined);
          expect(yield* within(result)).toStrictEqual(
            Option.some({ id: "p2", by: plugin("test/later"), root: plugin("test/later") }),
          );
        }).pipe(
          Effect.provide(
            probe({ plugins: [later(holding, release, result)], requires: [Later] }).pipe(
              Layer.provide(Logger.layer([collector])),
            ),
          ),
        );
        expect(warnings).toStrictEqual([]);
      }),
  );

  it.effect("interrupts its work when the layer closes", () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const interrupted = yield* Deferred.make<void>();
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* loaded([
            Plugin.define(A, {
              setup: () =>
                Lifecycle.afterStartup(
                  Deferred.succeed(started, undefined).pipe(
                    Effect.andThen(Effect.never),
                    Effect.onInterrupt(() => Deferred.succeed(interrupted, undefined)),
                  ),
                ),
            }),
          ]);
          yield* Deferred.await(started);
        }),
      );
      expect(yield* Deferred.isDone(interrupted)).toBe(true);
    }),
  );
});
