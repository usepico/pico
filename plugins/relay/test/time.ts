import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

// One turn of the event loop, in which sockets deliver what has arrived. The test's clock stands still.
const turn = Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));

// Sockets take real time, which a test cannot wait for on its clock, so it looks until they are done.
export const until = (holds: () => boolean): Effect.Effect<void> =>
  Effect.suspend(() => (holds() ? Effect.void : Effect.andThen(turn, until(holds))));

export const settled = Effect.repeat(turn, { times: 50 });

// Sends one byte over TCP and back, which is as slow on a busy machine as a ping and its answer are.
const echo = Effect.gen(function* () {
  const listener = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        socket: {
          data: (socket, bytes) => {
            socket.write(bytes);
          },
        },
      }),
    ),
    (listener) => Effect.sync(() => listener.stop(true)),
  );
  let back = () => {};
  const socket = yield* Effect.promise(() =>
    Bun.connect({ hostname: "127.0.0.1", port: listener.port, socket: { data: () => back() } }),
  );
  return {
    roundTrip: Effect.callback<void>((resume) => {
      back = () => resume(Effect.void);
      socket.write("x");
    }),
  };
});

// Moves the clock on in steps, with time between them for the sockets to answer pings in. The longest
// step that answers each ping is the 2 seconds between two of them.
export const elapse = (duration: Duration.Duration, step = Duration.millis(500)) =>
  Effect.gen(function* () {
    const { roundTrip } = yield* echo;
    yield* Effect.repeat(
      Effect.andThen(TestClock.adjust(step), Effect.repeat(roundTrip, { times: 4 })),
      { times: Duration.toMillis(duration) / Duration.toMillis(step) - 1 },
    );
  }).pipe(Effect.scoped);
