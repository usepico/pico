import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { type ActionFailed, Actions, type Uses } from "@usepico/kernel-api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import type { Run } from "./run-fibers.ts";
import { stateOf } from "./run-marks.ts";

export const recovery = <E, R>(
  offer: (run: Run) => Effect.Effect<void>,
  owed: Set<SessionId>,
  alone: (
    session: SessionId,
    effect: Effect.Effect<void, ActionFailed, Actions | Uses<typeof TranscriptApi.name>>,
  ) => Effect.Effect<unknown, E, R>,
) =>
  Effect.gen(function* () {
    const open: Array<SessionId> = [];
    const sort = (session: SessionId) =>
      Effect.map(stateOf(session), ({ state }) => {
        if (state._tag === "Archived" || state._tag === "Deleting") owed.add(session);
        if (state._tag === "Open") open.push(session);
      });
    const resume = (session: SessionId) =>
      Effect.flatMap(stateOf(session), ({ state }) =>
        state._tag === "Open" ? offer({ session, start: state.start, resume: true }) : Effect.void,
      );
    const logged =
      <A, E1, R1>(message: string, step: (session: SessionId) => Effect.Effect<A, E1, R1>) =>
      (session: SessionId) =>
        step(session).pipe(
          Effect.catchCause((cause) => Effect.logError(message, cause)),
          Effect.annotateLogs({ session }),
        );
    const recovered = yield* Deferred.make<void>();
    const recover = Effect.flatMap(Actions.call(TranscriptApi.actions.list, {}), (sessions) =>
      Effect.forEach(
        sessions,
        ({ id }) => logged("the loop could not read the session's state", sort)(id),
        { discard: true },
      ),
    ).pipe(
      Effect.catchCause((cause) =>
        Effect.logError("the loop could not list sessions to resume", cause),
      ),
      Effect.ensuring(Deferred.succeed(recovered, undefined)),
      Effect.andThen(
        Effect.suspend(() =>
          Effect.forEach(
            [...owed],
            logged("the loop could not run the archived hook again", (session) =>
              alone(session, Effect.void),
            ),
            { discard: true },
          ),
        ),
      ),
      Effect.andThen(
        Effect.suspend(() =>
          Effect.forEach(
            open,
            logged("the loop could not resume the session's open run", (session) =>
              alone(session, resume(session)),
            ),
            { discard: true },
          ),
        ),
      ),
    );
    return { recovered, recover };
  });
