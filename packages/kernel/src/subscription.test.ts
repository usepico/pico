import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as PubSub from "effect/PubSub";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import type { Enabled } from "@pico/kernel";
import {
  Action,
  ActionFailed,
  Actions,
  Decision,
  Kernel,
  KernelApi,
  Plugin,
  type Uses,
} from "@pico/kernel-api";
import { booted, settle } from "../test/boot.ts";
import { chain, ChainApi, following, probe } from "../test/chain.ts";
import { DriverApi, drive, forkOnStart } from "../test/drive.ts";
import { gate, gated } from "../test/gate.ts";
import { errors } from "../test/errors.ts";
import { type Feed, feed, FeedApi, feedProbe } from "../test/feed.ts";
import { GuardA, onActionCall, textOf } from "../test/guard.ts";
import { entry, type Lines } from "../test/plugins.ts";
import { work, WorkApi } from "../test/work.ts";

const Crashing = Schema.String.pipe(
  Schema.decodeTo(
    Schema.String,
    SchemaTransformation.transformEffect({
      decode: (text) => Effect.as(Effect.die(new Error("the decoder crashed")), text),
      encode: (text) => Effect.succeed(text),
    }),
  ),
);

const Balking = Schema.String.pipe(
  Schema.decodeTo(
    Schema.String,
    SchemaTransformation.transformEffect({
      decode: (text) => Effect.as(Effect.interrupt, text),
      encode: (text) => Effect.succeed(text),
    }),
  ),
);

const collected = <A, R>(stream: Stream.Stream<A, ActionFailed, R>) =>
  Effect.map(Effect.exit(Stream.runCollect(stream)), (exit) =>
    Exit.isSuccess(exit)
      ? exit.value
      : Option.match(Cause.findErrorOption(exit.cause), {
          onNone: () => "a defect",
          onSome: ({ reason }) => ({ [reason._tag]: reason.message }),
        }),
  );

describe("a subscription", () => {
  it.effect(
    "streams the handler's items encoded with the output schema, which Actions.subscribe decodes",
    () =>
      Effect.gen(function* () {
        const done = yield* Deferred.make<ReadonlyArray<unknown>>();
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi, WorkApi],
          setup: forkOnStart(
            Effect.flatMap(
              Effect.all([
                collected(Stream.unwrap(Kernel.subscribe(WorkApi.actions.ticks.name, {}))),
                collected(Stream.unwrap(Actions.subscribe(WorkApi.actions.ticks, {}))),
              ]),
              (all) => Deferred.succeed(done, all),
            ),
          ),
        });
        expect(yield* drive([entry(work([])), entry(driver)], done)).toStrictEqual([
          ["1", "2", "3"],
          [1, 2, 3],
        ]);
      }),
  );

  it.effect(
    "fails with Invalid for an action that does not stream or does not exist, and with Failed when the handler's stream fails, dies or streams an item that does not encode or that JSON cannot represent, and when the input's decoding dies, and ends empty when the input's decoding interrupts itself",
    () =>
      Effect.gen(function* () {
        const Broken = Plugin.api("test/broken", {
          actions: {
            items: Action.query({ description: "Fail.", stream: true, output: Schema.String }),
            odd: Action.query({
              description: "Stream a fraction as an integer.",
              stream: true,
              output: Schema.Int,
            }),
            crash: Action.query({ description: "Die.", stream: true, output: Schema.String }),
            nan: Action.query({ description: "Stream NaN.", stream: true, output: Schema.Number }),
            balk: Action.query({
              description: "Stream the text; decoding the text interrupts itself.",
              stream: true,
              input: Schema.Struct({ text: Balking }),
              output: Schema.String,
            }),
            strict: Action.query({
              description: "Stream the text; decoding the text dies.",
              stream: true,
              input: Schema.Struct({ text: Crashing }),
              output: Schema.String,
            }),
          },
        });
        const broken = Plugin.define(Broken, {
          setup: () =>
            Effect.succeed({
              items: {
                run: () =>
                  Effect.succeed(
                    Stream.concat(
                      Stream.make("one"),
                      Stream.fail(ActionFailed.failed("the feed broke")),
                    ),
                  ),
              },
              odd: { run: () => Effect.succeed(Stream.make(1.5)) },
              crash: { run: () => Effect.succeed(Stream.die(new Error("the feed crashed"))) },
              nan: { run: () => Effect.succeed(Stream.make(Number.NaN)) },
              balk: { run: ({ text }) => Effect.succeed(Stream.make(text)) },
              strict: { run: ({ text }) => Effect.succeed(Stream.make(text)) },
            }),
        });
        const done = yield* Deferred.make<ReadonlyArray<unknown>>();
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.flatMap(
              Effect.all([
                collected(
                  Stream.unwrap(Kernel.subscribe(WorkApi.actions.echo.name, { text: "hi" })),
                ),
                collected(Stream.unwrap(Kernel.subscribe("test/work/nope", {}))),
                collected(Stream.unwrap(Kernel.subscribe(Broken.actions.items.name, {}))),
                collected(Stream.unwrap(Kernel.subscribe(Broken.actions.odd.name, {}))),
                collected(Stream.unwrap(Kernel.subscribe(Broken.actions.crash.name, {}))),
                collected(Stream.unwrap(Kernel.subscribe(Broken.actions.nan.name, {}))),
                collected(
                  Stream.unwrap(Kernel.subscribe(Broken.actions.strict.name, { text: "hi" })),
                ),
                collected(
                  Stream.unwrap(Kernel.subscribe(Broken.actions.balk.name, { text: "hi" })),
                ),
              ]),
              (all) => Deferred.succeed(done, all),
            ),
          ),
        });
        const logs: Lines = [];
        const all = yield* drive([entry(work([])), entry(broken), entry(driver)], done).pipe(
          Effect.provide(errors(logs)),
        );
        expect(all).toStrictEqual([
          {
            Invalid:
              "test/work/echo does not stream its output, so it cannot be subscribed to; call it instead",
          },
          { Invalid: "action test/work/nope not found: no plugin that is on defines it" },
          { Failed: "the feed broke" },
          {
            Failed:
              "test/broken/odd streamed an item that does not match its output schema: Expected an integer",
          },
          {
            Failed:
              "test/broken/crash failed with an unexpected error; the details are in pico's log",
          },
          {
            Failed:
              "test/broken/nan streamed an item that JSON cannot represent, such as NaN or Infinity",
          },
          {
            Failed:
              "test/broken/strict failed with an unexpected error; the details are in pico's log",
          },
          [],
        ]);
        expect(logs).toStrictEqual([
          "test/broken/crash failed with a defect: the feed crashed",
          "test/broken/strict failed with a defect: the decoder crashed",
        ]);
      }),
  );

  it.effect("ends when the call it was made under ends", () =>
    Effect.gen(function* () {
      const seen = yield* probe;
      const driver = Plugin.define(DriverApi, {
        requires: [KernelApi],
        setup: forkOnStart(Effect.asVoid(Kernel.call(ChainApi.actions.follow.name, {}))),
      });
      yield* drive([entry(chain(seen)), entry(driver)], seen.ended);
      expect(seen.lines).toStrictEqual([
        'got "first"',
        "feed ended",
        "the subscriber's stream ended",
        "close test/chain",
      ]);
    }),
  );

  it.effect(
    "ends when the call it was made under ends while the subscriber has not taken the items the handler streamed",
    () =>
      Effect.gen(function* () {
        const seen = yield* probe;
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.andThen(
              Kernel.call(ChainApi.actions.skim.name, {}),
              Deferred.succeed(seen.resume, undefined),
            ),
          ),
        });
        yield* drive([entry(chain(seen)), entry(driver)], seen.ended);
        expect(seen.lines).toStrictEqual([
          'got "a"',
          'got "b"',
          "the subscriber's stream ended",
          "close test/chain",
        ]);
      }),
  );

  it.effect("ends when the call it was made under ends before the stream's handler starts", () =>
    Effect.gen(function* () {
      const seen = yield* probe;
      const driver = Plugin.define(DriverApi, {
        requires: [KernelApi],
        setup: forkOnStart(Effect.asVoid(Kernel.call(ChainApi.actions.glance.name, {}))),
      });
      yield* drive([entry(chain(seen)), entry(driver)], seen.ended);
      expect(seen.lines).toStrictEqual(["the subscriber's stream ended", "close test/chain"]);
    }),
  );

  it.effect("ends its handler's stream at shutdown before plugin scopes close", () =>
    Effect.gen(function* () {
      const seen = yield* probe;
      const Reader = Plugin.api("test/a-reader", {});
      const reader = Plugin.define(Reader, {
        requires: [KernelApi],
        setup: forkOnStart(following(seen.lines, seen.fed, seen.ended)),
      });
      yield* Effect.scoped(
        Effect.andThen(booted([entry(chain(seen)), entry(reader)]), Deferred.await(seen.fed)),
      );
      yield* Deferred.await(seen.ended);
      expect(seen.lines.slice(0, 3)).toStrictEqual([
        'got "first"',
        "feed ended",
        "close test/chain",
      ]);
      expect(seen.lines).toContain("the subscriber's stream ended");
    }),
  );

  it.effect(
    "ends when the subscriber drops it while its input decodes, and stops the decoding",
    () =>
      Effect.gen(function* () {
        const seen = yield* gated;
        const { GateApi, definition } = gate(seen);
        const done = yield* Deferred.make<boolean>();
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.gen(function* () {
              const reading = yield* Effect.forkChild(
                Stream.runDrain(
                  Stream.unwrap(Kernel.subscribe(GateApi.actions.watch.name, { text: "wait" })),
                ),
              );
              yield* Deferred.await(seen.entered);
              const dropping = yield* Effect.forkChild(Fiber.interrupt(reading));
              yield* settle;
              const dropped = dropping.pollUnsafe() !== undefined;
              yield* Deferred.succeed(seen.opened, undefined);
              yield* Deferred.succeed(done, dropped);
            }),
          ),
        });
        expect(yield* drive([entry(definition), entry(driver)], done)).toBe(true);
        expect(seen.lines).toStrictEqual(["decode interrupted"]);
      }),
  );
});

type Subscribing = Effect.Effect<
  Stream.Stream<unknown, ActionFailed>,
  ActionFailed,
  Scope.Scope | Kernel | Actions | Uses<typeof KernelApi.name> | Uses<typeof FeedApi.name>
>;

const fedBy = <A>(
  seen: Feed,
  script: Effect.Effect<
    A,
    never,
    Kernel | Actions | Uses<typeof KernelApi.name> | Uses<typeof FeedApi.name>
  >,
  plugins: ReadonlyArray<Enabled> = [],
) =>
  Effect.gen(function* () {
    const done = yield* Deferred.make<A>();
    const driver = Plugin.define(DriverApi, {
      requires: [KernelApi, FeedApi],
      setup: forkOnStart(Effect.flatMap(script, (result) => Deferred.succeed(done, result))),
    });
    return yield* drive([entry(feed(seen)), entry(work([])), ...plugins, entry(driver)], done);
  });

const subscribed = (subscribing: Subscribing) =>
  Effect.map(Effect.exit(Effect.scoped(subscribing)), (exit) =>
    Exit.isSuccess(exit)
      ? "a stream"
      : Option.match(Cause.findErrorOption(exit.cause), {
          onNone: () => "a defect",
          onSome: ({ reason }) => ({ [reason._tag]: reason.message }),
        }),
  );

const subscribedItems = <R>(
  subscribing: Effect.Effect<Stream.Stream<unknown, ActionFailed>, ActionFailed, R>,
) =>
  Effect.exit(Effect.scoped(Effect.flatMap(subscribing, Stream.runCollect))).pipe(
    Effect.map((exit) => (Exit.isSuccess(exit) ? exit.value : "a failure")),
  );

const listensOnReturn = (subscribe: Subscribing) =>
  Effect.gen(function* () {
    const seen = yield* feedProbe;
    const results = yield* fedBy(
      seen,
      Effect.gen(function* () {
        const published = yield* Deferred.make<void>();
        const subscriber = yield* Effect.forkChild(
          Effect.scoped(
            Effect.gen(function* () {
              const items = yield* subscribe;
              seen.lines.push("subscribe returned");
              yield* PubSub.publish(seen.bus, "a");
              yield* Deferred.succeed(published, undefined);
              return yield* Stream.runCollect(Stream.take(items, 1));
            }),
          ).pipe(Effect.orDie),
        );
        yield* Deferred.await(seen.entered);
        yield* settle;
        const atGate = [...seen.lines];
        yield* Deferred.succeed(seen.gate, undefined);
        yield* Deferred.await(published);
        yield* Deferred.await(seen.listening);
        yield* PubSub.publish(seen.bus, "z");
        return [atGate, yield* Fiber.join(subscriber)];
      }),
    );
    expect(results).toStrictEqual([["feed's setup waits at the gate"], ["a"]]);
    expect(seen.lines).toStrictEqual([
      "feed's setup waits at the gate",
      "feed listens",
      "subscribe returned",
    ]);
  });

const releasedPastTimeout = (name: string) =>
  Effect.gen(function* () {
    const seen = yield* feedProbe;
    const running = yield* Effect.forkChild(fedBy(seen, subscribed(Kernel.subscribe(name, {}))));
    yield* Deferred.await(seen.entered);
    yield* settle;
    yield* TestClock.adjust("5 seconds");
    yield* settle;
    const waiting = [running.pollUnsafe() === undefined, [...seen.lines]];
    yield* Deferred.succeed(seen.gate, undefined);
    return { waiting, result: yield* Fiber.join(running), lines: seen.lines };
  });

describe("subscribe", () => {
  it.effect(
    "returns once the handler's setup finished, so an item published right after it returns reaches the subscriber, through Actions.subscribe",
    () => listensOnReturn(Actions.subscribe(FeedApi.actions.feed, {})),
  );

  it.effect(
    "returns once the handler's setup finished, so an item published right after it returns reaches the subscriber, through Kernel.subscribe",
    () => listensOnReturn(Kernel.subscribe(FeedApi.actions.feed.name, {})),
  );

  it.effect(
    "fails with Failed, and returns no stream, when the setup fails, dies, or the handler returns no Effect of a stream",
    () =>
      Effect.gen(function* () {
        const seen = yield* feedProbe;
        const logs: Lines = [];
        const { broken, crash, bare, hollow } = FeedApi.actions;
        const results = yield* fedBy(
          seen,
          Effect.all([
            subscribed(Actions.subscribe(broken, {})),
            subscribed(Kernel.subscribe(broken.name, {})),
            subscribed(Kernel.subscribe(crash.name, {})),
            subscribed(Kernel.subscribe(bare.name, {})),
            subscribed(Kernel.subscribe(hollow.name, {})),
          ]),
        ).pipe(Effect.provide(errors(logs)));
        const unexpected = (name: string) => ({
          Failed: `${name} failed with an unexpected error; the details are in pico's log`,
        });
        expect(results).toStrictEqual([
          { Failed: "the bus is gone" },
          { Failed: "the bus is gone" },
          unexpected(crash.name),
          unexpected(bare.name),
          unexpected(hollow.name),
        ]);
        expect(logs).toStrictEqual([
          "test/feed/crash failed with a defect: the bus crashed",
          "test/feed/bare failed with a defect: the handler of test/feed/bare returned no Effect of a stream",
          "test/feed/hollow failed with a defect: the handler of test/feed/hollow returned no Effect of a stream",
        ]);
      }),
  );

  it.effect(
    "fails with Timeout once the setup has run for the kernel's default of 5 seconds, and closes the setup's scope",
    () =>
      Effect.gen(function* () {
        const seen = yield* feedProbe;
        const running = yield* Effect.forkChild(
          fedBy(seen, subscribed(Kernel.subscribe(FeedApi.actions.stuck.name, {}))),
        );
        yield* Deferred.await(seen.entered);
        yield* settle;
        yield* TestClock.adjust("4900 millis");
        yield* settle;
        expect(running.pollUnsafe()).toBeUndefined();
        expect(seen.lines).toStrictEqual([]);
        yield* TestClock.adjust("100 millis");
        expect(yield* Fiber.join(running)).toStrictEqual({
          Timeout: "test/feed/stuck timed out after 5s before its stream started",
        });
        expect(seen.lines).toStrictEqual(["stuck's setup scope closed"]);
      }),
  );

  it.effect(
    "past the timeout, fails with the setup's own failure when the setup ends with one, and with Timeout when it returns its stream, closing its scope",
    () =>
      Effect.gen(function* () {
        expect(yield* releasedPastTimeout(FeedApi.actions.late.name)).toStrictEqual({
          waiting: [true, []],
          result: { Failed: "the bus came back too late" },
          lines: [],
        });
        expect(yield* releasedPastTimeout(FeedApi.actions.overdue.name)).toStrictEqual({
          waiting: [true, []],
          result: { Timeout: "test/feed/overdue timed out after 5s before its stream started" },
          lines: ["overdue's setup scope closed"],
        });
      }),
  );

  it.effect(
    "fails with Invalid for an input that does not decode, and with Denied for a call the action-call hook blocks, without running the setup",
    () =>
      Effect.gen(function* () {
        const seen = yield* feedProbe;
        const guard = Plugin.define(GuardA, {
          setup: onActionCall((value) =>
            Effect.succeed(
              textOf(value) === "no"
                ? { call: value.call, decision: Decision.block("no feeds today") }
                : value,
            ),
          ),
        });
        const results = yield* fedBy(
          seen,
          Effect.all([
            subscribed(Kernel.subscribe(FeedApi.actions.feed.name, { text: "hi" })),
            subscribed(Kernel.subscribe(FeedApi.actions.feed.name, { text: "no" })),
          ]),
          [entry(guard)],
        );
        expect(results).toStrictEqual([
          {
            Invalid: "invalid input for test/feed/feed: it takes no fields, and it got text",
          },
          { Denied: "no feeds today" },
        ]);
        expect(seen.lines).toStrictEqual([]);
      }),
  );

  it.effect(
    "keeps the setup's resources and the call's id until the subscriber's scope closes, then closes the setup's scope and frees the id",
    () =>
      Effect.gen(function* () {
        const seen = yield* feedProbe;
        const echo = WorkApi.actions.echo.name;
        const results = yield* fedBy(
          seen,
          Effect.gen(function* () {
            const [id, live, during] = yield* Effect.scoped(
              Effect.gen(function* () {
                yield* Effect.orDie(Effect.asVoid(Kernel.subscribe(FeedApi.actions.held.name, {})));
                const id = yield* Deferred.await(seen.entered);
                yield* settle;
                const live = [...seen.lines];
                return [id, live, yield* Kernel.call(echo, { text: "during" }, { id })] as const;
              }),
            );
            const closed = [...seen.lines];
            return [live, during, closed, yield* Kernel.call(echo, { text: "after" }, { id })];
          }),
        );
        expect(results).toStrictEqual([
          [],
          {
            _tag: "Failure",
            code: "invalid",
            message:
              "the call id c1 is taken by a call that has not ended; give the call another id or leave the id out",
          },
          ["held's setup scope closed"],
          { _tag: "Success", output: { text: "after" } },
        ]);
      }),
  );

  it.effect(
    "stops the call when the subscriber is interrupted while the setup runs, closing the setup's scope and freeing the id",
    () =>
      Effect.gen(function* () {
        const seen = yield* feedProbe;
        const results = yield* fedBy(
          seen,
          Effect.gen(function* () {
            const subscriber = yield* Effect.forkChild(
              Effect.scoped(Kernel.subscribe(FeedApi.actions.stuck.name, {})),
            );
            const id = yield* Deferred.await(seen.entered);
            const dropping = yield* Effect.forkChild(Fiber.interrupt(subscriber));
            yield* settle;
            const dropped = dropping.pollUnsafe() !== undefined;
            const closed = [...seen.lines];
            const again = yield* Kernel.call(WorkApi.actions.echo.name, { text: "again" }, { id });
            return [dropped, closed, again];
          }),
        );
        expect(results).toStrictEqual([
          true,
          ["stuck's setup scope closed"],
          { _tag: "Success", output: { text: "again" } },
        ]);
      }),
  );

  it.effect("returns an empty stream when shutdown starts while its input decodes", () =>
    Effect.gen(function* () {
      const seen = yield* gated;
      const { GateApi, definition } = gate(seen);
      const done = yield* Deferred.make<unknown>();
      const driver = Plugin.define(DriverApi, {
        requires: [KernelApi],
        setup: forkOnStart(
          Effect.uninterruptible(
            Effect.flatMap(
              subscribedItems(Kernel.subscribe(GateApi.actions.watch.name, { text: "wait" })),
              (items) => Deferred.succeed(done, items),
            ),
          ),
        ),
      });
      yield* Effect.scoped(
        Effect.andThen(booted([entry(definition), entry(driver)]), Deferred.await(seen.entered)),
      );
      expect(yield* Deferred.await(done)).toStrictEqual([]);
    }),
  );

  it.effect("returns an empty stream when shutdown stops the setup", () =>
    Effect.gen(function* () {
      const seen = yield* feedProbe;
      const done = yield* Deferred.make<unknown>();
      const driver = Plugin.define(DriverApi, {
        requires: [KernelApi, FeedApi],
        setup: forkOnStart(
          Effect.uninterruptible(
            Effect.flatMap(
              subscribedItems(Kernel.subscribe(FeedApi.actions.stuck.name, {})),
              (items) => Deferred.succeed(done, items),
            ),
          ),
        ),
      });
      yield* Effect.scoped(
        Effect.andThen(booted([entry(feed(seen)), entry(driver)]), Deferred.await(seen.entered)),
      );
      expect(yield* Deferred.await(done)).toStrictEqual([]);
      expect(seen.lines).toStrictEqual(["stuck's setup scope closed"]);
    }),
  );
});
