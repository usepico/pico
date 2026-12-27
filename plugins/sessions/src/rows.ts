import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import type { Child, Store } from "./store.ts";

const hasEntries = (session: SessionId) =>
  Effect.map(
    Actions.call(TranscriptApi.actions.read, { session, limit: 1 }),
    ({ entries }) => entries.length > 0,
  );

export const childRows = (store: Store, children: Set<SessionId>) => {
  const deleting = new Set<SessionId>();
  const forget = (child: SessionId) =>
    Effect.andThen(
      Effect.orDie(store.forget(child)),
      Effect.sync(() => {
        children.delete(child);
        deleting.delete(child);
      }),
    );
  const stands = hasEntries;
  const rowOf = <E, R>(id: string, gone: (row: Child) => Effect.Effect<void, E, R>) =>
    Effect.gen(function* () {
      const row = yield* Effect.orDie(store.child(id));
      if (row === undefined) return undefined;
      if (yield* stands(row.child)) return row;
      yield* gone(row);
      yield* forget(row.child);
      return undefined;
    });
  return {
    listedStands: (child: SessionId) =>
      deleting.has(child) ? stands(child) : Effect.succeed(true),
    rowOf,
    forget,
    childrenOf: <E, R>(parent: SessionId, gone: (row: Child) => Effect.Effect<void, E, R>) =>
      Effect.flatMap(Effect.orDie(store.childrenOf(parent)), (rows) =>
        Effect.filter(rows, (child) => Effect.map(rowOf(child, gone), (row) => row !== undefined)),
      ),
    deleting: (session: SessionId) =>
      Effect.sync(() => {
        if (children.has(session)) deleting.add(session);
      }),
    isChild: (session: SessionId) =>
      !children.has(session)
        ? Effect.succeed(false)
        : !deleting.has(session)
          ? Effect.succeed(true)
          : Effect.map(
              rowOf(session, () => Effect.void),
              (row) => row !== undefined,
            ),
  };
};

export type ChildRows = ReturnType<typeof childRows>;
