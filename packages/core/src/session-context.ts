import * as Effect from "effect/Effect";
import {
  type ActionName,
  type ActionSpec,
  type CallId,
  type Context,
  type Entry,
  Seq,
  type SessionId,
  SessionNotFound,
} from "@pico/plugin-api";
import { type ContextRegistration, runEntry, runInit } from "./context-hooks.ts";
import { coreApply } from "./core-apply.ts";
import type { ResultText } from "./result-text.ts";
import type { Store } from "./store.ts";

export interface Built {
  readonly context: Context;
  readonly lastSeq: Seq;
  readonly stalls: number;
  readonly reply:
    | { readonly seq: Seq; readonly calls: ReadonlyMap<CallId, ActionName> }
    | undefined;
}

export const contextBuilder = (
  store: Store["Service"],
  hooks: ReadonlyArray<ContextRegistration>,
  actions: ReadonlyArray<ActionSpec>,
  text: ResultText,
) => {
  const apply = (built: Built, entry: Entry): Effect.Effect<Built> =>
    coreApply(built, entry, text).pipe(
      Effect.flatMap((applied) =>
        Effect.map(runEntry(hooks, applied.context, entry), (context) => ({
          ...applied,
          context,
        })),
      ),
    );
  const load = (session: SessionId) =>
    Effect.gen(function* () {
      const row = yield* store.session(session);
      if (row === undefined) return yield* new SessionNotFound({ session });
      const entries = yield* store.read(session);
      const empty: Context = { session: row, system: [], actions, messages: [], state: {} };
      const initial: Built = {
        context: yield* runInit(hooks, empty),
        lastSeq: Seq.make(0),
        stalls: 0,
        reply: undefined,
      };
      return yield* Effect.reduce(entries, () => initial, apply);
    });
  return { load, apply };
};
