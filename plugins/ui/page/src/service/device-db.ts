import * as SqliteClient from "@effect/sql-sqlite-wasm/SqliteClient";
import * as Data from "effect/Data";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Schema from "effect/Schema";
import { WorkerFailed } from "./worker-failed.ts";

export class DeviceDbUnavailable extends Data.TaggedError("DeviceDbUnavailable")<{
  readonly reason: string;
}> {
  override get message() {
    return `the device database could not open: ${this.reason}`;
  }
}

const isWorkerFailed = Schema.is(WorkerFailed);

const watchedWorker = (url: string, failed: Deferred.Deferred<never, DeviceDbUnavailable>) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const worker = new Worker(url, { type: "module" });
      const fail = (reason: string) =>
        Deferred.doneUnsafe(failed, Exit.fail(new DeviceDbUnavailable({ reason })));
      worker.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
        if (isWorkerFailed(data)) fail(data[1]);
      });
      worker.addEventListener("error", (event) => fail(event.message));
      return worker;
    }),
    (worker) => Effect.sync(() => worker.terminate()),
  );

// The device database: SQLite in a module worker over OPFS, one connection per origin, so a second
// window on the same origin cannot open it and fails with DeviceDbUnavailable.
export const DeviceDb = (workerUrl: string) =>
  KeyValueStore.layerSql().pipe(
    Layer.provideMerge(
      Layer.effectContext(
        Effect.gen(function* () {
          const failed = yield* Deferred.make<never, DeviceDbUnavailable>();
          // SqliteClient waits for the worker's ready message uninterruptibly, so the build runs
          // detached and a failed worker abandons it instead of waiting on its interruption.
          const client = yield* Layer.build(
            SqliteClient.layer({ worker: watchedWorker(workerUrl, failed) }),
          ).pipe(Effect.forkDetach);
          return yield* Effect.raceFirst(Fiber.join(client), Deferred.await(failed));
        }),
      ),
    ),
  );
