import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import type { Store } from "./store.ts";

// Drops only versions written before pico/transcript listed the sessions, as a later one may belong
// to a session created since.
export const forgetDeleted = (store: Store) =>
  Effect.gen(function* () {
    const through = yield* store.newest();
    const sessions = yield* Actions.call(TranscriptApi.actions.list, {});
    yield* store.dropOthers(
      sessions.map(({ id }) => id),
      through,
    );
  });

// Versions anchored before the session's oldest entry belong to a deleted session whose id a new one
// took; a version written after newest may belong to the new one.
export const forgetReplaced = (store: Store, session: SessionId) =>
  Effect.gen(function* () {
    const through = yield* store.newest(session);
    if (through === undefined) return;
    const { entries } = yield* Actions.call(TranscriptApi.actions.read, { session, limit: 1 });
    yield* store.dropBefore(session, through, entries[0]?.seq);
  });
