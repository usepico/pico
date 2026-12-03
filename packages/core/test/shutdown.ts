import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import { Sessions } from "@pico/plugin-api";
import { s1 } from "./conversation.ts";
import { transcriptIn } from "./file.ts";
import { input, tempFile, withMillis } from "./fixtures.ts";
import { probe } from "./probe.ts";
import { type Answer, linesOf, models, scripted } from "./scripted.ts";

type Definition = NonNullable<Parameters<typeof probe>[0]["plugins"]>[number];

export const closingClock =
  (tripped: () => boolean) =>
  (close: Effect.Effect<void>, real: Clock.Clock): Clock.Clock =>
    withMillis(
      real,
      Effect.suspend(() =>
        tripped()
          ? close.pipe(
              Effect.andThen(Effect.repeat(Effect.yieldNow, { times: 100 })),
              Effect.andThen(real.currentTimeMillis),
            )
          : real.currentTimeMillis,
      ),
    );

export const shutdown = (options: {
  readonly answers: ReadonlyArray<Answer>;
  readonly plugins: (close: Effect.Effect<void>) => ReadonlyArray<Definition>;
  readonly clock?: (close: Effect.Effect<void>, real: Clock.Clock) => Clock.Clock;
}) =>
  Effect.gen(function* () {
    const database = yield* tempFile;
    const provider = yield* scripted();
    yield* provider.answer(...options.answers);
    const scope = yield* Scope.make();
    const closed = yield* Deferred.make<void>();
    const close = Effect.asVoid(
      Effect.forkDetach(
        Scope.close(scope, Exit.void).pipe(Effect.andThen(Deferred.succeed(closed, undefined))),
        { startImmediately: true },
      ),
    );
    const real = yield* Clock.Clock;
    const clock = options.clock?.(close, real) ?? real;
    const context = yield* Layer.buildWithScope(
      probe({ database, plugins: [provider.plugin, models(), ...options.plugins(close)] }),
      scope,
    ).pipe(Effect.provideService(Clock.Clock, clock));
    yield* Effect.gen(function* () {
      yield* Sessions.create({ id: s1, cwd: "/work/S1" });
      yield* Sessions.send(s1, input("N1", "Print a test page."));
    }).pipe(Effect.provideContext(context));
    yield* Deferred.await(closed);
    return linesOf(transcriptIn(database, s1));
  });
