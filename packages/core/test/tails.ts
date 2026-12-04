import { heapStats } from "bun:jsc";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import type { Entry, SessionId } from "@pico/plugin-api";
import { transcriptIn } from "./file.ts";
import { withMillis } from "./fixtures.ts";

export const libraryIn = (database: string, sessions: ReadonlyArray<SessionId>) =>
  sessions.flatMap((session) => transcriptIn(database, session)).toSorted((a, b) => a.seq - b.seq);

export const seqsOf = (entries: ReadonlyArray<Entry>) => entries.map((entry) => entry.seq);

// The send that reads this clock holds its pico.db transaction open at its `nth` reading, after
// the rows it inserted before that reading.
export const heldAt = (nth: number) =>
  Effect.gen(function* () {
    const reached = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const real = yield* Clock.Clock;
    let readings = 0;
    const clock = withMillis(
      real,
      Effect.suspend(() =>
        ++readings === nth
          ? Deferred.succeed(reached, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.andThen(real.currentTimeMillis),
            )
          : real.currentTimeMillis,
      ),
    );
    return {
      hold: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.provideService(effect, Clock.Clock, clock),
      reached: Deferred.await(reached),
      release: Deferred.succeed(release, undefined),
    };
  });

export const settle = Effect.repeat(Effect.yieldNow, { times: 100 });

// One full collection can leave garbage from just before it alive; the second frees it.
export const liveObjects = () => {
  Bun.gc(true);
  Bun.gc(true);
  return heapStats().objectCount;
};
