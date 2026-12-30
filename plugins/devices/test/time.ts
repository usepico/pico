import * as Effect from "effect/Effect";

// One turn of the event loop, in which sockets deliver what has arrived. The test's clock stands still.
const turn = Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));

// Sockets take real time, which a test cannot wait for on its clock, so it looks until they are done.
export const until = (holds: () => boolean): Effect.Effect<void> =>
  Effect.suspend(() => (holds() ? Effect.void : Effect.andThen(turn, until(holds))));

export const settled = Effect.repeat(turn, { times: 50 });
