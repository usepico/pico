import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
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
    yield* store.drop(gone.map((session) => ({ session, range: { through } })));
    return sessions;
  });

// Drops the session's messages from before its oldest entry, which belong to a session
// pico/transcript deleted and a new one may have taken the id of; answers whether any went.
export const forgetReplaced = (store: Store, session: SessionId) =>
  Effect.gen(function* () {
    const through = yield* store.newest(session);
    if (through === undefined) return false;
    const { entries } = yield* Actions.call(TranscriptApi.actions.read, { session, limit: 1 });
    const first = entries[0];
    const dropped = yield* store.drop([
      { session, range: first === undefined ? { through } : { before: first.seq } },
    ]);
    return dropped > 0;
  });
