import * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Actions } from "@usepico/kernel-api";
import { type Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { messageKinds, messagesOf } from "./messages.ts";
import type { Store } from "./store.ts";

const pageSize = 200;

const catchUp = (store: Store, session: SessionId, from: Seq | undefined) =>
  Effect.gen(function* () {
    let after = from;
    for (;;) {
      const { entries } = yield* Actions.call(TranscriptApi.actions.read, {
        session,
        ...(after === undefined ? {} : { after }),
        where: { _tag: "In", field: "kind", values: messageKinds },
        limit: pageSize,
      });
      yield* store.insert(messagesOf(entries));
      const last = entries.at(-1);
      if (entries.length < pageSize || last === undefined) return;
      after = last.seq;
    }
  });

// The index holds every entry up to the stored through, which advances only with the tail once
// every session has caught up: the tail delivers entries in seq order, so each one it delivers
// comes after every entry that the catch-up or the tail indexed before it.
const ingestOnce = (store: Store) =>
  Effect.gen(function* () {
    const tail = yield* Actions.subscribe(TranscriptApi.actions.tail, {});
    const sessions = yield* Actions.call(TranscriptApi.actions.list, {});
    const live = new Set<string>(sessions.map(({ id }) => id));
    for (const session of yield* store.sessions) if (!live.has(session)) yield* store.drop(session);
    const through = yield* store.through;
    for (const { id } of sessions) yield* catchUp(store, id, through);
    yield* Stream.runForEachArray(tail, (entries) => {
      const last = entries.at(-1);
      return last === undefined ? Effect.void : store.tailed(last.seq, messagesOf(entries));
    });
  }).pipe(Effect.scoped);

export const ingest = (store: Store) =>
  Effect.forever(
    Effect.catchCauseIf(
      ingestOnce(store),
      (cause) => !Cause.hasInterruptsOnly(cause),
      (cause) =>
        Effect.andThen(
          Effect.logWarning(
            "pico/history stopped indexing messages; it starts again from what it indexed in 5 seconds",
            cause,
          ),
          Effect.sleep(Duration.seconds(5)),
        ),
    ),
  );
