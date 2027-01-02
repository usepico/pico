import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import { Copies, Daemon } from "@usepico/ui/client";
import { PdfUiApi } from "../api.ts";

// Pico has the file and cannot be reached.
export class Away extends Data.TaggedError("Away") {}

// The data files of pdf.js, from this device or else from pico. The version is in the key, so that a new pdf.js never
// reads the files of an older one.
export const dataFile = (version: string, name: string) =>
  Effect.gen(function* () {
    const copies = yield* Copies;
    const daemon = yield* Daemon;
    const key = `pdf.js ${version} ${name}`;
    const began = yield* copies.begin;
    const kept = yield* copies.get(key, "");
    if (kept !== null) return kept.data;
    const { data } = yield* daemon.call(PdfUiApi.actions.read, { name });
    yield* Effect.forkDetach(copies.put(key, "", { meta: "", data, began }));
    return data;
  });
