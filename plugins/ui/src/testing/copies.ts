import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Copies } from "@usepico/ui/client";

export interface Kept {
  readonly meta: string;
  readonly data: Uint8Array;
  readonly readAt: number;
}

// The copies of a device with no size limit and no database, as parts by key in the map given.
export const memoryCopiesOver = (held: Map<string, Map<string, Kept>>) =>
  Copies.of({
    get: (key, part) =>
      Effect.sync(() => {
        const kept = held.get(key)?.get(part);
        return kept === undefined ? null : { meta: kept.meta, data: kept.data };
      }),
    put: (key, part, copy) =>
      Effect.sync(() => {
        const parts = held.get(key) ?? new Map<string, Kept>();
        if ((parts.get(part)?.readAt ?? 0) <= copy.readAt) parts.set(part, copy);
        held.set(key, parts);
      }),
    delete: (key) => Effect.sync(() => void held.delete(key)),
  });

export const memoryCopies = (held: Map<string, Map<string, Kept>> = new Map()) =>
  Layer.succeed(Copies, memoryCopiesOver(held));
