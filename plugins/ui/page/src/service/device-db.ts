import * as SqliteClient from "@effect/sql-sqlite-wasm/SqliteClient";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { Leaving } from "./leaving.ts";
import { WorkerFailed } from "./worker-failed.ts";

class DeviceDbUnavailable extends Data.TaggedError("DeviceDbUnavailable")<{
  readonly reason: string;
}> {
  override get message() {
    return `the device database could not open: ${this.reason}`;
  }
}

const isWorkerFailed = Schema.is(WorkerFailed);

// What a worker says while the worker of the page that was reloaded, or another window, has the files.
// WebKit up to iOS 18 names it InvalidStateError.
const isHeld = (error: unknown) =>
  error instanceof DeviceDbUnavailable &&
  /^(?:NoModificationAllowedError|InvalidStateError):/u.test(error.reason);

const watchedWorker = (
  url: string,
  failed: Deferred.Deferred<never, DeviceDbUnavailable>,
  opened: (worker: Worker) => void,
) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const worker = new Worker(url, { type: "module" });
      opened(worker);
      const fail = (reason: string) =>
        Deferred.doneUnsafe(failed, Exit.fail(new DeviceDbUnavailable({ reason })));
      worker.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
        if (!isWorkerFailed(data)) return;
        // It may hold some of the files, which the next one needs.
        worker.terminate();
        fail(data[1]);
      });
      worker.addEventListener("error", (event) => fail(event.message));
      return worker;
    }),
    (worker) => Effect.sync(() => worker.terminate()),
  );

const openedClient = (url: string, opened: (worker: Worker) => void) =>
  Effect.gen(function* () {
    const failed = yield* Deferred.make<never, DeviceDbUnavailable>();
    // SqliteClient waits for the worker's ready message uninterruptibly, so the build runs detached
    // and a failed worker abandons it instead of waiting on its interruption.
    const client = yield* Layer.build(
      SqliteClient.layer({ worker: watchedWorker(url, failed, opened) }),
    ).pipe(Effect.forkDetach);
    return yield* Effect.raceFirst(Fiber.join(client), Deferred.await(failed));
  });

// The device database: SQLite in a module worker over OPFS, one connection per origin, so a second
// window on the same origin cannot open it and fails with DeviceDbUnavailable. The worker of a page
// that was reloaded keeps the files until its last write ends, so opening waits up to 3 s for them.
export const DeviceDb = (workerUrl: string) =>
  KeyValueStore.layerSql().pipe(
    Layer.provideMerge(
      Layer.effectContext(
        Effect.gen(function* () {
          let worker: Worker | undefined;
          const client = yield* openedClient(workerUrl, (opened) => {
            worker = opened;
          }).pipe(
            Effect.retry({
              while: isHeld,
              schedule: Schedule.spaced("50 millis").pipe(Schedule.upTo({ duration: "3 seconds" })),
            }),
          );
          // SqliteClient drops an answer to -1, an id none of its requests has.
          const hand = (sql: string, params: ReadonlyArray<unknown>) =>
            worker?.postMessage([-1, sql, params]);
          return Context.add(client, Leaving, Leaving.through(hand));
        }),
      ),
    ),
  );
