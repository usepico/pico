import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Seq, SessionId } from "@pico/plugin-api";
import type { Store } from "./store.ts";

export interface RunRef {
  readonly session: SessionId;
  readonly runStart: Seq;
}

export const sameRun = (a: RunRef, b: RunRef): boolean =>
  a.session === b.session && a.runStart === b.runStart;

export const CurrentRun = Context.Reference<RunRef | undefined>("@pico/core/CurrentRun", {
  defaultValue: () => undefined,
});

export class RunClosed extends Schema.TaggedError<RunClosed, { readonly brand: unique symbol }>()(
  "RunClosed",
  { session: SessionId, runStart: Seq },
) {}

export const stillOpen = (store: Store["Service"]) => (run: RunRef) =>
  Effect.gen(function* () {
    if ((yield* store.openRun(run.session)) !== run.runStart) return yield* new RunClosed(run);
  });

export const whileOpen = (store: Store["Service"]) => {
  const open = stillOpen(store);
  return <A, E, R>(run: RunRef, write: Effect.Effect<A, E, R>) =>
    store.transaction(Effect.andThen(open(run), write));
};
