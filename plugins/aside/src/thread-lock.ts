import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";

interface Lock {
  readonly semaphore: Semaphore.Semaphore;
  users: number;
}

export const threadLocks = () => {
  const locks = new Map<string, Lock>();
  return <A, E, R>(key: string, effect: Effect.Effect<A, E, R>) =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const lock = locks.get(key) ?? { semaphore: Semaphore.makeUnsafe(1), users: 0 };
        lock.users += 1;
        locks.set(key, lock);
        return lock;
      }),
      (lock) => lock.semaphore.withPermit(effect),
      (lock) =>
        Effect.sync(() => {
          lock.users -= 1;
          if (lock.users === 0) locks.delete(key);
        }),
    );
};
