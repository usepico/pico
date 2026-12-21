import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { type Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import type { Child, Store } from "./store.ts";

const edgeSeq = (session: SessionId, order: "asc" | "desc") =>
  Effect.map(
    Actions.call(TranscriptApi.actions.read, { session, order, limit: 1 }),
    ({ entries: [entry] }) => entry?.seq,
  );

export const childRows = (store: Store, children: Set<SessionId>) => {
  const deleting = new Map<SessionId, Seq>();
  const forget = (child: SessionId) =>
    Effect.andThen(
      Effect.orDie(store.forget(child)),
      Effect.sync(() => {
        children.delete(child);
        deleting.delete(child);
      }),
    );
  const stands = (child: SessionId) =>
    Effect.map(edgeSeq(child, "asc"), (first) => {
      const newest = deleting.get(child);
      return first !== undefined && (newest === undefined || first <= newest);
    });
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
      children.has(session)
        ? Effect.map(edgeSeq(session, "desc"), (newest) => {
            if (newest !== undefined) deleting.set(session, newest);
          })
        : Effect.void,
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
