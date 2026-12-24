import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";

// Holds each hash this process computes from now on until the test opens the gate.
export const holdingHashes = Effect.gen(function* () {
  const reached = yield* Deferred.make<void>();
  const opened = Promise.withResolvers<void>();
  const { subtle } = crypto;
  const digest = subtle.digest.bind(subtle);
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      subtle.digest = async (algorithm, data) => {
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
  return { reached: Deferred.await(reached), open: Effect.sync(() => opened.resolve()) };
});
