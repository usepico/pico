import * as OpfsWorker from "@effect/sql-sqlite-wasm/OpfsWorker";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { WorkerFailed } from "./service/worker-failed.ts";

declare const self: Parameters<typeof OpfsWorker.run>[0]["port"];

Effect.runFork(
  OpfsWorker.run({ port: self, dbName: "device.db" }).pipe(
    Effect.catchCause((cause) =>
      Schema.encodeEffect(WorkerFailed)(["failed", String(Cause.squash(cause))]).pipe(
        Effect.map((message) => self.postMessage(message)),
        Effect.orDie,
      ),
    ),
  ),
);
