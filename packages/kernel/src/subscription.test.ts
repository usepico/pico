import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as Stream from "effect/Stream";
import { Action, ActionFailed, Actions, Kernel, KernelApi, Plugin } from "@pico/kernel-api";
import { booted, settle } from "../test/boot.ts";
import { chain, ChainApi, following, probe } from "../test/chain.ts";
import { DriverApi, drive, forkOnStart } from "../test/drive.ts";
import { gate, gated } from "../test/gate.ts";
import { errors } from "../test/errors.ts";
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
                collected(Kernel.subscribe(WorkApi.actions.ticks.name, {})),
                collected(Actions.subscribe(WorkApi.actions.ticks, {})),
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
                  Stream.concat(
                    Stream.make("one"),
                    Stream.fail(ActionFailed.failed("the feed broke")),
                  ),
              },
              odd: { run: () => Stream.make(1.5) },
              crash: { run: () => Stream.die(new Error("the feed crashed")) },
              nan: { run: () => Stream.make(Number.NaN) },
              balk: { run: ({ text }) => Stream.make(text) },
              strict: { run: ({ text }) => Stream.make(text) },
            }),
        });
        const done = yield* Deferred.make<ReadonlyArray<unknown>>();
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.flatMap(
              Effect.all([
                collected(Kernel.subscribe(WorkApi.actions.echo.name, { text: "hi" })),
                collected(Kernel.subscribe("test/work/nope", {})),
                collected(Kernel.subscribe(Broken.actions.items.name, {})),
                collected(Kernel.subscribe(Broken.actions.odd.name, {})),
                collected(Kernel.subscribe(Broken.actions.crash.name, {})),
                collected(Kernel.subscribe(Broken.actions.nan.name, {})),
                collected(Kernel.subscribe(Broken.actions.strict.name, { text: "hi" })),
                collected(Kernel.subscribe(Broken.actions.balk.name, { text: "hi" })),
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
                Stream.runDrain(Kernel.subscribe(GateApi.actions.watch.name, { text: "wait" })),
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
