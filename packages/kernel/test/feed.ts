import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Action, ActionFailed, type CallId, Plugin } from "@usepico/kernel-api";
import type { Lines } from "./plugins.ts";

export const FeedApi = Plugin.api("test/feed", {
  actions: {
    feed: Action.define({
      description:
        "Wait until the gate opens, then stream each text published on the bus from then on.",
      stream: true,
      output: Schema.String,
    }),
    held: Action.define({
      description: "Stream nothing until the subscription ends.",
      stream: true,
      output: Schema.String,
    }),
    stuck: Action.define({
      description: "Never finish setting up the stream.",
      stream: true,
      output: Schema.String,
    }),
    late: Action.define({
      description:
        "Wait without interruption until the gate opens, then fail while setting up the stream.",
      stream: true,
      output: Schema.String,
    }),
    overdue: Action.define({
      description:
        "Wait without interruption until the gate opens, then return a stream of nothing.",
      stream: true,
      output: Schema.String,
    }),
    broken: Action.define({
      description: "Fail while setting up the stream.",
      stream: true,
      output: Schema.String,
    }),
    crash: Action.define({
      description: "Die while setting up the stream.",
      stream: true,
      output: Schema.String,
    }),
    bare: Action.define({
      description: "Return a stream without a setup.",
      stream: true,
      output: Schema.String,
    }),
    hollow: Action.define({
      description: "Set up a text instead of a stream.",
      stream: true,
      output: Schema.String,
    }),
  },
});

export interface Feed {
  readonly lines: Lines;
  readonly bus: PubSub.PubSub<string>;
  readonly gate: Deferred.Deferred<void>;
  readonly entered: Deferred.Deferred<CallId>;
  readonly listening: Deferred.Deferred<void>;
}

export const feedProbe = Effect.all({
  lines: Effect.sync((): Lines => []),
  bus: PubSub.unbounded<string>(),
  gate: Deferred.make<void>(),
  entered: Deferred.make<CallId>(),
  listening: Deferred.make<void>(),
});

export const feed = ({ lines, bus, gate, entered, listening }: Feed) => {
  const line = (text: string) => Effect.sync(() => lines.push(text));
  const closes = (name: string) => Effect.addFinalizer(() => line(`${name}'s setup scope closed`));
  return Plugin.define(FeedApi, {
    setup: () =>
      Effect.succeed({
        feed: {
          run: (_input, call) =>
            Effect.gen(function* () {
              yield* line("feed's setup waits at the gate");
              yield* Deferred.succeed(entered, call.id);
              yield* Deferred.await(gate);
              const subscription = yield* PubSub.subscribe(bus);
              yield* line("feed listens");
              yield* Deferred.succeed(listening, undefined);
              return Stream.fromSubscription(subscription);
            }),
        },
        held: {
          run: (_input, call) =>
            Effect.gen(function* () {
              yield* closes("held");
              yield* Deferred.succeed(entered, call.id);
              return Stream.never;
            }),
        },
        stuck: {
          run: (_input, call) =>
            Effect.gen(function* () {
              yield* closes("stuck");
              yield* Deferred.succeed(entered, call.id);
              return yield* Effect.never;
            }),
        },
        late: {
          run: (_input, call) =>
            Effect.uninterruptible(
              Effect.gen(function* () {
                yield* Deferred.succeed(entered, call.id);
                yield* Deferred.await(gate);
                return yield* ActionFailed.failed("the bus came back too late");
              }),
            ),
        },
        overdue: {
          run: (_input, call) =>
            Effect.uninterruptible(
              Effect.gen(function* () {
                yield* closes("overdue");
                yield* Deferred.succeed(entered, call.id);
                yield* Deferred.await(gate);
                return Stream.never;
              }),
            ),
        },
        broken: { run: () => Effect.fail(ActionFailed.failed("the bus is gone")) },
        crash: { run: () => Effect.die(new Error("the bus crashed")) },
        bare: { run: () => Stream.make("text") as never },
        hollow: { run: () => Effect.succeed("text") as never },
      }),
  });
};
