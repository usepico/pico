import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { Actions, Hooks } from "@usepico/kernel-api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { LoopApi } from "./api.ts";
import type { Run } from "./run-fibers.ts";
import { stateOf } from "./run-marks.ts";
import type { sessionGates } from "./session-gate.ts";

export const recovery = (
  offer: (run: Run) => Effect.Effect<void>,
  gates: ReturnType<typeof sessionGates>,
) =>
  Effect.gen(function* () {
    const resume = (session: SessionId) =>
      Effect.flatMap(stateOf(session), ({ state }) =>
        state._tag === "Open"
          ? Effect.as(offer({ session, start: state.start, resume: true }), [])
          : Effect.succeed(state._tag === "Archived" ? [session] : []),
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.as(Effect.logError("the loop could not resume the session's open run", cause), []),
        ),
        Effect.annotateLogs({ session }),
      );
    const rearchive = (session: SessionId) =>
      gates
        .alone(
          session,
          undefined,
          Effect.flatMap(stateOf(session), ({ state }) =>
            state._tag === "Archived"
              ? Effect.asVoid(Hooks.run(LoopApi.hooks.archived, { session, archived: true }))
              : Effect.void,
          ),
        )
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logError("the loop could not run the archived hook again", cause),
          ),
          Effect.annotateLogs({ session }),
        );
    const recovered = yield* Deferred.make<void>();
    const recover = Effect.flatMap(Actions.call(TranscriptApi.actions.list, {}), (sessions) =>
      Effect.map(
        Effect.forEach(sessions, ({ id }) => resume(id)),
        (archived) => archived.flat(),
      ),
    ).pipe(
      Effect.catchCause((cause) =>
        Effect.as(Effect.logError("the loop could not list sessions to resume", cause), []),
      ),
      Effect.ensuring(Deferred.succeed(recovered, undefined)),
      Effect.flatMap((archived) => Effect.forEach(archived, rearchive, { discard: true })),
    );
    return { recovered, recover };
  });
