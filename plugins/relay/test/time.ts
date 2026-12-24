import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

// One turn of the event loop, in which sockets deliver what has arrived. The test's clock stands still.
const turn = Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));

// Sockets take real time, which a test cannot wait for on its clock, so it looks until they are done.
export const until = (holds: () => boolean): Effect.Effect<void> =>
  Effect.suspend(() => (holds() ? Effect.void : Effect.andThen(turn, until(holds))));

export const settled = Effect.repeat(turn, { times: 50 });

const step = Duration.millis(500);

// Moves the clock on in steps, with turns between them for the sockets to answer pings in.
export const elapse = (duration: Duration.Duration) =>
  Effect.repeat(Effect.andThen(TestClock.adjust(step), Effect.repeat(turn, { times: 20 })), {
    times: Duration.toMillis(duration) / Duration.toMillis(step) - 1,
  });
