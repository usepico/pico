import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import type { SessionId } from "@usepico/transcript/api";

export const sessionGates = () => {
  const locks = new Map<SessionId, Semaphore.Semaphore>();
  const deleting = new Set<SessionId>();
  const lockOf = (session: SessionId) => {
    const lock = locks.get(session) ?? Semaphore.makeUnsafe(1);
    locks.set(session, lock);
    return lock;
  };
  return {
    alone: <A, E, R, G>(
      session: SessionId,
      gone: G,
      effect: Effect.Effect<A, E, R>,
    ): Effect.Effect<A | G, E, R> =>
      Effect.suspend(() =>
        lockOf(session).withPermit(
          Effect.suspend((): Effect.Effect<A | G, E, R> =>
            deleting.has(session) ? Effect.succeed(gone) : effect,
          ),
        ),
      ),
    deleting: <G, A, E, R, B, E2, R2>(
      session: SessionId,
      gone: G,
      refusal: Effect.Effect<A | undefined, E, R>,
      deletion: Effect.Effect<B, E2, R2>,
    ): Effect.Effect<G | A | B, E | E2, R | R2> =>
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const lock = lockOf(session);
          yield* restore(lock.take(1));
          const refused = yield* Effect.suspend(
            (): Effect.Effect<{ readonly answer: G | A } | undefined, E, R> =>
              deleting.has(session)
                ? Effect.succeed({ answer: gone })
                : Effect.map(refusal, (answer) => {
                    if (answer !== undefined) return { answer };
                    deleting.add(session);
                    return undefined;
                  }),
          ).pipe(Effect.ensuring(lock.release(1)));
          if (refused !== undefined) return refused.answer;
          return yield* restore(deletion).pipe(
            Effect.ensuring(Effect.sync(() => deleting.delete(session))),
          );
        }),
      ),
  };
};
