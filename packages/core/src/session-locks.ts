import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import type { SessionId } from "@pico/plugin-api";

interface Held {
  readonly lock: Semaphore.Semaphore;
  holders: number;
}

export const sessionLocks = () => {
  const held = new Map<SessionId, Held>();
  const enter = (session: SessionId) =>
    Effect.sync(() => {
      const entry = held.get(session) ?? { lock: Semaphore.makeUnsafe(1), holders: 0 };
      entry.holders += 1;
      held.set(session, entry);
      return entry;
    });
  const leave = (session: SessionId, entry: Held) =>
    Effect.sync(() => {
      entry.holders -= 1;
      if (entry.holders === 0) held.delete(session);
    });
  return <A, E, R>(session: SessionId, effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.acquireUseRelease(
      enter(session),
      (entry) => entry.lock.withPermit(effect),
      (entry) => leave(session, entry),
    );
};
