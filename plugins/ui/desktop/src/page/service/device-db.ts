import * as SqliteClient from "@effect/sql-sqlite-wasm/SqliteClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";

// The device database: SQLite in a module worker over OPFS, one connection per origin, so a second
// window on the same origin waits for the first to close it.
export const DeviceDb = (workerUrl: string) =>
  KeyValueStore.layerSql().pipe(
    Layer.provideMerge(
      SqliteClient.layer({
        worker: Effect.acquireRelease(
          Effect.sync(() => new Worker(workerUrl, { type: "module" })),
          (worker) => Effect.sync(() => worker.terminate()),
        ),
      }),
    ),
  );
