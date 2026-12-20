import * as OpfsWorker from "@effect/sql-sqlite-wasm/OpfsWorker";
import * as Effect from "effect/Effect";

declare const self: Parameters<typeof OpfsWorker.run>[0]["port"];

Effect.runFork(OpfsWorker.run({ port: self, dbName: "device.db" }));
