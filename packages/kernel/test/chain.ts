import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Action, type Call, Kernel, KernelApi, Outcome, Plugin } from "@pico/kernel-api";
import type { Lines } from "./plugins.ts";

const Frame = Schema.Struct({ id: Schema.String, action: Schema.String, by: Schema.String });
const CallShape = Schema.Struct({ ...Frame.fields, chain: Schema.Array(Frame) });

export const ChainApi = Plugin.api("test/chain", {
  actions: {
    whoami: Action.query({ description: "Return the call.", output: CallShape }),
    relay: Action.command({
      description: "Call whoami twice from the handler's fiber.",
      output: Schema.Array(Outcome),
    }),
    spawn: Action.command({
      description: "Call whoami with under from another fiber, and again once the handler ended.",
      output: Outcome,
    }),
    lend: Action.command({
      description: "Hand out the call, and run until interrupted.",
      output: Schema.String,
    }),
    parent: Action.command({
      description: "Start hold with under from another fiber, and return once it started.",
      output: Schema.String,
    }),
    hold: Action.command({ description: "Run until interrupted.", output: Schema.String }),
    feed: Action.query({
      description: "Stream one item, then nothing until the stream ends.",
      stream: true,
      output: Schema.String,
    }),
    follow: Action.command({
      description: "Follow feed from another fiber, and return once the first item came.",
      output: Schema.String,
    }),
    glance: Action.command({
      description: "Start following feed from another fiber, and return at once.",
      output: Schema.String,
    }),
  },
});

export interface Probe {
  readonly lines: Lines;
  readonly lent: Deferred.Deferred<Call>;
  readonly ended: Deferred.Deferred<void>;
  readonly late: Deferred.Deferred<ReadonlyArray<Outcome>>;
  readonly child: Deferred.Deferred<Outcome>;
  readonly started: Deferred.Deferred<void>;
  readonly fed: Deferred.Deferred<void>;
}

export const probe = Effect.all({
  lines: Effect.sync((): Lines => []),
  lent: Deferred.make<Call>(),
  ended: Deferred.make<void>(),
  late: Deferred.make<ReadonlyArray<Outcome>>(),
  child: Deferred.make<Outcome>(),
  started: Deferred.make<void>(),
  fed: Deferred.make<void>(),
});

const whoami = ChainApi.actions.whoami.name;

const shown = (value: unknown) => JSON.stringify(value);

export const following = (
  lines: Lines,
  fed: Deferred.Deferred<void>,
  over: Deferred.Deferred<void>,
) =>
  Stream.runForEach(Kernel.subscribe(ChainApi.actions.feed.name, {}), (item) =>
    Effect.andThen(
      Effect.sync(() => lines.push(`got ${shown(item)}`)),
      Deferred.succeed(fed, undefined),
    ),
  ).pipe(
    Effect.ignore,
    Effect.ensuring(
      Effect.andThen(
        Effect.sync(() => lines.push("the subscriber's stream ended")),
        Deferred.succeed(over, undefined),
      ),
    ),
  );

export const chain = ({ lines, lent, ended, late, child, started, fed }: Probe) =>
  Plugin.define(ChainApi, {
    requires: [KernelApi],
    setup: () =>
      Effect.as(
        Effect.addFinalizer(() => Effect.sync(() => lines.push("close test/chain"))),
        {
          whoami: { run: (_input, call) => Effect.succeed(call) },
          relay: { run: () => Effect.all([Kernel.call(whoami, {}), Kernel.call(whoami, {})]) },
          spawn: {
            run: (_input, call) =>
              Effect.gen(function* () {
                const joined = yield* Deferred.make<Outcome>();
                yield* Effect.forkDetach(
                  Effect.gen(function* () {
                    yield* Deferred.succeed(
                      joined,
                      yield* Kernel.call(whoami, {}, { under: call }),
                    );
                    yield* Deferred.await(ended);
                    yield* Deferred.succeed(
                      late,
                      yield* Effect.all([
                        Kernel.call(whoami, {}, { under: call }),
                        Kernel.call(whoami, {}),
                      ]),
                    );
                  }),
                );
                return yield* Deferred.await(joined);
              }),
          },
          lend: {
            run: (_input, call) => Effect.andThen(Deferred.succeed(lent, call), Effect.never),
          },
          parent: {
            run: (_input, call) =>
              Effect.gen(function* () {
                yield* Effect.forkDetach(
                  Effect.flatMap(
                    Kernel.call(ChainApi.actions.hold.name, {}, { under: call }),
                    (outcome) => Deferred.succeed(child, outcome),
                  ),
                );
                yield* Deferred.await(started);
                return "returned";
              }),
          },
          hold: {
            run: () =>
              Effect.andThen(Deferred.succeed(started, undefined), Effect.never).pipe(
                Effect.onInterrupt(() => Effect.sync(() => lines.push("hold interrupted"))),
              ),
          },
          feed: {
            run: () =>
              Stream.concat(Stream.make("first"), Stream.never).pipe(
                Stream.ensuring(Effect.sync(() => lines.push("feed ended"))),
              ),
          },
          follow: {
            run: () =>
              Effect.andThen(
                Effect.forkDetach(following(lines, fed, ended)),
                Effect.as(Deferred.await(fed), "returned"),
              ),
          },
          glance: {
            run: () =>
              Effect.as(
                Effect.forkDetach(following(lines, fed, ended), { startImmediately: true }),
                "returned",
              ),
          },
        },
      ),
  });
