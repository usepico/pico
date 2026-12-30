import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";

// Holds each hash this process computes from now on until the test opens the gate.
export const holdingHashes = Effect.gen(function* () {
  const reached = yield* Deferred.make<void>();
  let held = 0;
  const opened = Promise.withResolvers<void>();
  const { subtle } = crypto;
  const digest = subtle.digest.bind(subtle);
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      subtle.digest = async (algorithm, data) => {
        held++;
        Deferred.doneUnsafe(reached, Effect.void);
        await opened.promise;
        return digest(algorithm, data);
      };
    }),
    () =>
      Effect.sync(() => {
        opened.resolve();
        subtle.digest = digest;
      }),
  );
  return {
    reached: Deferred.await(reached),
    held: () => held,
    letNewThrough: Effect.sync(() => {
      subtle.digest = digest;
    }),
    open: Effect.sync(() => opened.resolve()),
  };
});
