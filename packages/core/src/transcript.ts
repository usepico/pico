import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { type Seq, type SessionId, Transcript } from "@pico/plugin-api";
import type { Store } from "./store.ts";

const pageSize = 100;

const tail = (store: Store["Service"], after: Seq, session: SessionId | undefined) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const wakeUp = yield* store.wakeUp(session);
      return Stream.paginate(after, (last: Seq) =>
        Effect.gen(function* () {
          const entries = yield* Effect.orDie(
            store.entriesAfter(last, { session, limit: pageSize }),
          );
          if (entries.length === 0) yield* Queue.take(wakeUp);
          return [entries, Option.some(entries.at(-1)?.seq ?? last)] as const;
        }),
      );
    }),
  );

export const transcriptOf = (store: Store["Service"]): Context.Context<Transcript> =>
  Context.make(
    Transcript,
    Transcript.of({
      read: (session, options) => Effect.orDie(store.read(session, options)),
      tail: (after, options) => tail(store, after, options?.session),
    }),
  );
