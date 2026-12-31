import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Copies } from "@usepico/ui/client";

export interface Kept {
  readonly meta: string;
  readonly data: Uint8Array;
  readonly began: number;
}

// The copies of a device with no size limit and no database, as parts by key in the map given.
export const memoryCopiesOver = (held: Map<string, Map<string, Kept>>) => {
  let clock = 0;
  const deleted = new Map<string, number>();
  return Copies.of({
    get: (key, part) =>
      Effect.sync(() => {
        const kept = held.get(key)?.get(part);
        return kept === undefined ? null : { meta: kept.meta, data: kept.data };
      }),
    begin: Effect.sync(() => (clock += 1)),
    put: (key, part, copy) =>
      Effect.sync(() => {
        const parts = held.get(key) ?? new Map<string, Kept>();
        if (copy.began < (deleted.get(key) ?? 0) || copy.began < (parts.get(part)?.began ?? 0))
          return;
        parts.set(part, copy);
        held.set(key, parts);
      }),
    delete: (key, began) =>
      Effect.sync(() => {
        deleted.set(key, Math.max(began, deleted.get(key) ?? 0));
        const parts = held.get(key);
        if (parts === undefined) return;
        for (const [part, kept] of parts) if (kept.began <= began) parts.delete(part);
        if (parts.size === 0) held.delete(key);
      }),
  });
};

export const memoryCopies = (held: Map<string, Map<string, Kept>> = new Map()) =>
  Layer.succeed(Copies, memoryCopiesOver(held));
