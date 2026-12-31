import * as Effect from "effect/Effect";
import type * as Semaphore from "effect/Semaphore";
import { Copies } from "@usepico/ui/client";
import { type deviceCopies, rowSize } from "./device-copies.ts";

const rowsOf = (data: Uint8Array) => Math.ceil(data.length / rowSize);

const quietly = <A>(what: string, fallback: A) =>
  Effect.catch((error: unknown) =>
    Effect.as(Effect.logWarning(`a copy could not be ${what}`, error), fallback),
  );

// The Copies of one plugin over its table. One copy is written at a time through writing, so that two
// writes of a key never leave a mix of their rows.
export const copiesOver = (
  table: ReturnType<Effect.Success<ReturnType<typeof deviceCopies>>>,
  writing: Semaphore.Semaphore,
  limit: number,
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
    put: (key, part, { meta, data, readAt }) =>
      writing
        .withPermits(1)(
          Effect.gen(function* () {
            if (data.length > limit) return yield* table.dropPart(key, part);
            yield* table.makeRoom(key, part, limit - data.length);
            const id = yield* table.store(key, part, meta, data.length, readAt);
            if (id === null) return;
            for (let n = 0; n < rowsOf(data); n++)
              yield* table.addRow(id, n, data.subarray(n * rowSize, (n + 1) * rowSize));
            yield* table.trim(id, rowsOf(data));
          }),
        )
        .pipe(quietly("kept", undefined), Effect.asVoid),
    delete: (key) => table.drop(key).pipe(quietly("removed", undefined), Effect.asVoid),
  });
