import * as Effect from "effect/Effect";
import type { ActionName, ActionSpec, Caller, CallPart, RunEnd, SessionId } from "@pico/plugin-api";
import { callsOf } from "./core-apply.ts";
import { failure, type Registered } from "./invoke.ts";
import type { RunRef } from "./open-run.ts";
import { stalledAt } from "./retry.ts";
import { unansweredCalls } from "./run-entries.ts";
import type { Built } from "./session-context.ts";
import type { Store } from "./store.ts";

interface Steps<E> {
  readonly guarded: <A, E2>(run: RunRef, write: Effect.Effect<A, E2>) => Effect.Effect<A, E | E2>;
  readonly held: (session: SessionId) => Effect.Effect<Built, E>;
  readonly answer: (
    run: RunRef,
    part: CallPart,
    by: Caller,
    offered: ReadonlyArray<ActionSpec>,
  ) => Effect.Effect<unknown, E>;
  readonly loop: (run: RunRef) => Effect.Effect<RunEnd, E>;
}

export const resume =
  <E>(store: Store["Service"], registry: ReadonlyMap<ActionName, Registered>, steps: Steps<E>) =>
  (run: RunRef) =>
    Effect.gen(function* () {
      const { session } = run;
      const { guarded, answer, loop } = steps;
      yield* guarded(run, store.append(session, "resume", {}));
      const { context, stalls } = yield* steps.held(session);
      const stalled = stalledAt(stalls);
      if (stalled !== undefined) return { _tag: "Failed", error: stalled.error } satisfies RunEnd;
      const tail = yield* store.fromLastModelResult(session, run.runStart);
      const [reply] = tail;
      if (reply?.kind !== "model-result" || reply.data._tag !== "Reply") return yield* loop(run);
      if (callsOf(reply.data).length === 0) return { _tag: "Done" } satisfies RunEnd;
      const [first, ...later] = unansweredCalls(tail);
      if (first === undefined) return yield* loop(run);
      const by: Caller = { _tag: "Model", reply: reply.seq, seen: reply.data.seen };
      const action = registry.get(first.action)?.action;
      if (action !== undefined && (action.kind === "query" || action.replaySafe))
        yield* answer(run, first, by, context.actions);
      else
        yield* guarded(
          run,
          store.append(session, "action-result", {
            _tag: "Direct",
            call: first.id,
            outcome: failure(
              "interrupted",
              "pico restarted while this ran; it may or may not have taken effect",
            ),
          }),
        );
      for (const part of later) yield* answer(run, part, by, context.actions);
      return yield* loop(run);
    });
