import { EditStore } from "@oh-my-pi/pi-natives";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

export interface Reads {
  readonly store: EditStore;
  readonly checked: boolean;
}

export const sessionReads: Effect.Effect<
  (session: string | undefined) => Effect.Effect<Reads, never, Scope.Scope>,
  never,
  Scope.Scope
> = Effect.gen(function* () {
  const stores = new Map<string, EditStore>();
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const store of stores.values()) store.close();
    }),
  );
  return (session) => {
    if (session === undefined)
      return Effect.acquireRelease(
        Effect.sync(() => ({ store: new EditStore(), checked: false })),
        ({ store }) => Effect.sync(() => store.close()),
      );
    return Effect.sync(() => {
      const found = stores.get(session);
      if (found !== undefined) return { store: found, checked: true };
      const store = new EditStore();
      stores.set(session, store);
      return { store, checked: true };
    });
  };
});

export const onDisk = (path: string) => {
  const disk = new EditStore();
  const tag = disk.recordSnapshotFile(path);
  const text = tag === null ? null : disk.headText(path);
  disk.close();
  return tag === null ? undefined : { tag, text };
};
