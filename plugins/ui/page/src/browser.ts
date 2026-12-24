import * as Effect from "effect/Effect";
import { DeviceDb } from "./service/device-db.ts";
import type { ImportBundle } from "./service/plugins.ts";

export const importInPage: ImportBundle = (text) =>
  Effect.acquireUseRelease(
    Effect.sync(() => URL.createObjectURL(new Blob([text], { type: "text/javascript" }))),
    (url) => Effect.tryPromise({ try: (): Promise<unknown> => import(url), catch: String }),
    (url) => Effect.sync(() => URL.revokeObjectURL(url)),
  );

// The device database of the page's origin, in the worker that scripts/build.ts puts beside the page.
export const deviceDb = DeviceDb(new URL("worker.js", location.href).href);
