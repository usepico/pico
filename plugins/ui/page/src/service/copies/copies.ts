import * as Effect from "effect/Effect";
import type * as Semaphore from "effect/Semaphore";
import { Copies } from "@usepico/ui/client";
import { type deviceCopies, rowSize } from "./device-copies.ts";

const rowsOf = (data: Uint8Array) => Math.ceil(data.length / rowSize);

const quietly = <A>(what: string, fallback: A) =>
  Effect.catch((error: unknown) =>
    Effect.as(Effect.logWarning(`a copy could not be ${what}`, error), fallback),
  );

// The order of the reads of one plugin's keys. Only one page holds the device database, so the order is
// kept in memory.
export interface Ordering {
  readonly begin: Effect.Effect<number>;
  // Whether a put whose read began at began may go on, which it may not when a later put or a delete of the
  // key came first. An accepted put is remembered.
  readonly accept: (key: string, part: string, began: number) => boolean;
  // Notes a delete of the key taken at began, after which puts that began earlier are not accepted.
  readonly deleted: (key: string, began: number) => void;
  // The parts of the key that a put accepted after began, which a delete taken at began leaves.
  readonly newer: (key: string, began: number) => ReadonlyArray<string>;
}

export const ordering = (): Ordering => {
  let clock = 0;
  const accepted = new Map<string, Map<string, number>>();
  const deletedAt = new Map<string, number>();
  return {
    begin: Effect.sync(() => (clock += 1)),
    accept: (key, part, began) => {
      const parts = accepted.get(key) ?? new Map<string, number>();
      if (began < (deletedAt.get(key) ?? 0) || began < (parts.get(part) ?? 0)) return false;
      parts.set(part, began);
      accepted.set(key, parts);
      return true;
    },
    deleted: (key, began) => {
      deletedAt.set(key, Math.max(began, deletedAt.get(key) ?? 0));
    },
    newer: (key, began) =>
      [...(accepted.get(key) ?? [])].filter(([, at]) => at > began).map(([part]) => part),
  };
};

// The Copies of one plugin over its table. One copy is written or removed at a time through writing, and
// a write is a series of statements that leaves, wherever the page stops, a copy that is whole or one that reads
// as absent.
export const copiesOver = (
  table: ReturnType<Effect.Success<ReturnType<typeof deviceCopies>>>,
  writing: Semaphore.Semaphore,
  limit: number,
  order: Ordering,
) =>
  Copies.of({
    get: (key, part) =>
      Effect.gen(function* () {
        const held = yield* table.use(key, part);
        if (held === null) return null;
        const data = new Uint8Array(held.size);
        for (let n = 0; n * rowSize < held.size; n++) {
          const row = yield* table.row(held.id, n);
          if (row === null || row.length !== Math.min(rowSize, held.size - n * rowSize))
            return null;
          data.set(row, n * rowSize);
        }
        return { meta: held.meta, data };
      }).pipe(quietly("read", null)),
    begin: order.begin,
    put: (key, part, { meta, data, began }) =>
      writing
        .withPermits(1)(
          Effect.gen(function* () {
            if (!order.accept(key, part, began)) return;
            yield* table.dropPart(key, part);
            if (data.length > limit) return;
            const others = yield* table.others(key, part);
            const kept = others + data.length > limit ? 0 : others;
            if (kept === 0 && others > 0) yield* table.drop(key);
            yield* table.makeRoom(key, limit - data.length - kept);
            const id = yield* table.store(key, part, meta, data.length);
            if (id === null) return;
            for (let n = 0; n < rowsOf(data); n++)
              yield* table.addRow(id, n, data.slice(n * rowSize, (n + 1) * rowSize));
          }),
        )
        .pipe(quietly("kept", undefined), Effect.asVoid),
    delete: (key, began) =>
      Effect.sync(() => order.deleted(key, began)).pipe(
        Effect.andThen(
          writing.withPermits(1)(Effect.suspend(() => table.drop(key, order.newer(key, began)))),
        ),
        quietly("removed", undefined),
        Effect.asVoid,
      ),
  });
