import type { EditStore } from "@oh-my-pi/pi-natives";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { Hooks } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { natives } from "./natives.ts";
import type { Copy } from "./source.ts";

export interface Reads {
  readonly store: EditStore;
  readonly checked: boolean;
  readonly copies: Map<string, Copy>;
}

const newReads = (checked: boolean): Reads => ({
  store: new (natives().EditStore)(),
  checked,
  copies: new Map(),
});

export const sessionReads: Effect.Effect<
  (session: string | undefined) => Effect.Effect<Reads, never, Scope.Scope>,
  never,
  Hooks | Scope.Scope
> = Effect.gen(function* () {
  const sessions = new Map<string, Reads>();
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const { store } of sessions.values()) store.close();
    }),
  );
  yield* Hooks.on(
    LoopApi.hooks.deleted,
    (deleted) =>
      Effect.sync(() => {
        sessions.delete(deleted.session);
        return deleted;
      }),
    { stage: "extend" },
  );
  return (session) => {
    if (session === undefined)
      return Effect.acquireRelease(
        Effect.sync(() => newReads(false)),
        ({ store }) => Effect.sync(() => store.close()),
      );
    return Effect.sync(() => {
      const reads = sessions.get(session) ?? newReads(true);
      sessions.set(session, reads);
      return reads;
    });
  };
});

export const onDisk = (path: string) => {
  const disk = new (natives().EditStore)();
  const tag = disk.recordSnapshotFile(path);
  const text = tag === null ? null : disk.headText(path);
  disk.close();
  return tag === null ? undefined : { tag, text };
};
