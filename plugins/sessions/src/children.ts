import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Actions } from "@usepico/kernel-api";
import { TranscriptApi } from "@usepico/transcript/api";
import type { ChildRows } from "./rows.ts";
import type { Store } from "./store.ts";

export const childPairs = (store: Store, rows: ChildRows) =>
  Effect.gen(function* () {
    const changed = yield* store.changed;
    const sessions = yield* Actions.subscribe(TranscriptApi.actions.sessions, {});
    const pairs = Effect.flatMap(Effect.orDie(store.pairs), (pairs) =>
      Effect.filter(pairs, ({ child }) => rows.stands(child)),
    );
    return Stream.merge(Stream.fromQueue(changed), sessions).pipe(
      Stream.mapEffect(() => pairs),
      Stream.changes,
    );
  });
