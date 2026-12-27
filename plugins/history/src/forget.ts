import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { TranscriptApi } from "@usepico/transcript/api";
import type { Store } from "./store.ts";

// Each check drops only messages indexed before it asked pico/transcript: their entries were
// written before the question, so the answer knows their session. A message indexed meanwhile may
// belong to a session the answer missed, and stays.

// Drops the messages of every session pico/transcript no longer lists, and answers the list.
export const forgetDeleted = (store: Store) =>
  Effect.gen(function* () {
    const through = yield* store.newest();
    const sessions = yield* Actions.call(TranscriptApi.actions.list, {});
    if (through === undefined) return sessions;
    const live = new Set<string>(sessions.map(({ id }) => id));
    const gone = (yield* store.sessions).filter((session) => !live.has(session));
    yield* store.drop(gone, through);
    return sessions;
  });
