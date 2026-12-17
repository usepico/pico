import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import type { Run } from "./run-fibers.ts";
import { stateOf } from "./run-marks.ts";

export const recovery = <E, R>(
  offer: (run: Run) => Effect.Effect<void>,
  owed: Set<SessionId>,
  pay: (session: SessionId) => Effect.Effect<unknown, E, R>,
) =>
  Effect.gen(function* () {
    const resume = (session: SessionId) =>
      Effect.flatMap(stateOf(session), ({ state }) => {
        if (state._tag === "Archived") owed.add(session);
        return state._tag === "Open"
          ? offer({ session, start: state.start, resume: true })
          : Effect.void;
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logError("the loop could not resume the session's open run", cause),
        ),
        Effect.annotateLogs({ session }),
      );
    const repay = (session: SessionId) =>
      pay(session).pipe(
        Effect.catchCause((cause) =>
          Effect.logError("the loop could not run the archived hook again", cause),
        ),
        Effect.annotateLogs({ session }),
      );
    const recovered = yield* Deferred.make<void>();
    const recover = Effect.flatMap(Actions.call(TranscriptApi.actions.list, {}), (sessions) =>
      Effect.forEach(sessions, ({ id }) => resume(id), { discard: true }),
    ).pipe(
      Effect.catchCause((cause) =>
        Effect.logError("the loop could not list sessions to resume", cause),
      ),
      Effect.ensuring(Deferred.succeed(recovered, undefined)),
      Effect.andThen(Effect.suspend(() => Effect.forEach([...owed], repay, { discard: true }))),
    );
    return { recovered, recover };
  });
