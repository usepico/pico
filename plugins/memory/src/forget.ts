import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { TranscriptApi } from "@usepico/transcript/api";
import type { Store } from "./store.ts";

// Drops only versions written before pico/transcript listed the sessions, as a later one may belong
// to a session created since.
export const forgetDeleted = (store: Store) =>
  Effect.gen(function* () {
    const through = yield* store.newest;
    if (through === undefined) return;
    const sessions = yield* Actions.call(TranscriptApi.actions.list, {});
    yield* store.dropOthers(
      sessions.map(({ id }) => id),
      through,
    );
  });
