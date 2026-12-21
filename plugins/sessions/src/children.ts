import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Actions } from "@usepico/kernel-api";
import { TranscriptApi } from "@usepico/transcript/api";
import type { Store } from "./store.ts";

export const childPairs = (store: Store) =>
  Effect.gen(function* () {
    const changed = yield* store.changed;
    const sessions = yield* Actions.subscribe(TranscriptApi.actions.sessions, {});
    const pairs = Effect.gen(function* () {
      const rows = yield* Effect.orDie(store.pairs);
      const existing = new Set(
        (yield* Actions.call(TranscriptApi.actions.list, {})).map(({ id }) => id),
      );
      return rows.filter(({ child }) => existing.has(child));
    });
    return Stream.merge(Stream.fromQueue(changed), sessions).pipe(
      Stream.mapEffect(() => pairs),
      Stream.changes,
    );
  });
