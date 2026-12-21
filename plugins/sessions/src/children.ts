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
    const pairs = Effect.gen(function* () {
      const pairs = yield* Effect.orDie(store.pairs);
      const listed = yield* Actions.call(TranscriptApi.actions.list, {});
      const ids = new Set(listed.map(({ id }) => id));
      return yield* Effect.filter(pairs, ({ child }) =>
        ids.has(child) ? rows.listedStands(child) : Effect.succeed(false),
      );
    });
    return Stream.merge(Stream.fromQueue(changed), sessions).pipe(
      Stream.mapEffect(() => pairs),
      Stream.changes,
    );
  });
