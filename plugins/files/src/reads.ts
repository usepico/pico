import { EditStore } from "@oh-my-pi/pi-natives";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

// What one call knows of what was read: a session's store, whose seen lines the call checks, or a
// store of its own that starts empty and that no other call sees.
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
