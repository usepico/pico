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

// Drops the versions of a session pico/transcript no longer has, so a search finds none of them
// when the start-up sweep failed.
export const forgetGone = (store: Store, session: SessionId) =>
  Effect.gen(function* () {
    if ((yield* Actions.call(TranscriptApi.actions.session, { session })) === null)
      yield* store.drop(session);
  });
