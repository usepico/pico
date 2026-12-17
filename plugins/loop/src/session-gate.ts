import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import type { SessionId } from "@usepico/transcript/api";

interface Gate {
  readonly lock: Semaphore.Semaphore;
  users: number;
}

export const sessionGates = <B, E, R2>(
  background: (effect: Effect.Effect<void, never, R2>) => Effect.Effect<void>,
) => {
  const gates = new Map<SessionId, Gate>();
  const deletions = new Map<SessionId, Deferred.Deferred<B, E>>();
  const gated = <A, E1, R>(session: SessionId, effect: Effect.Effect<A, E1, R>) =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const gate = gates.get(session) ?? { lock: Semaphore.makeUnsafe(1), users: 0 };
        gate.users += 1;
        gates.set(session, gate);
        return gate;
      }),
      (gate) => gate.lock.withPermit(effect),
      (gate) =>
        Effect.sync(() => {
          gate.users -= 1;
          if (gate.users === 0) gates.delete(session);
        }),
    );
  return {
    held: () => gates.size,
    alone: <A, E1, R, G>(
      session: SessionId,
      gone: G,
      effect: Effect.Effect<A, E1, R>,
    ): Effect.Effect<A | G, E1, R> =>
      gated(
        session,
        Effect.suspend((): Effect.Effect<A | G, E1, R> =>
          deletions.has(session) ? Effect.succeed(gone) : effect,
        ),
      ),
    deleting: <A, E1, R>(
      session: SessionId,
      refusal: Effect.Effect<A | undefined, E1, R>,
      deletion: Effect.Effect<B, E, R2>,
    ): Effect.Effect<A | B, E1 | E, R> =>
      Effect.flatMap(
        gated(
          session,
          Effect.gen(function* () {
            const running = deletions.get(session);
            if (running !== undefined) return { running } as const;
            const refused = yield* refusal;
            if (refused !== undefined) return { refused } as const;
            return yield* Effect.uninterruptible(
              Effect.gen(function* () {
                const done = yield* Deferred.make<B, E>();
                deletions.set(session, done);
                yield* background(
                  Effect.flatMap(Effect.exit(deletion), (exit) =>
                    Effect.andThen(
                      Effect.sync(() => deletions.delete(session)),
                      Deferred.done(done, exit),
                    ),
                  ),
                );
                return { running: done } as const;
              }),
            );
          }),
        ),
        (started): Effect.Effect<A | B, E> =>
          "refused" in started ? Effect.succeed(started.refused) : Deferred.await(started.running),
      ),
  };
};
