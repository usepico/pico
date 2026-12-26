import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import type { SessionId } from "@usepico/transcript/api";

export const sessionLocks = () => {
  const locks = new Map<SessionId, Semaphore.Semaphore>();
  return (session: SessionId) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.suspend(() => {
        const lock = locks.get(session) ?? Semaphore.makeUnsafe(1);
        locks.set(session, lock);
        return lock.withPermit(effect);
      });
};
