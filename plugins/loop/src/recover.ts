import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import type { Run } from "./run-fibers.ts";
import { openRunOf } from "./run-marks.ts";

export const recovery = (offer: (run: Run) => Effect.Effect<void>) =>
  Effect.gen(function* () {
    const resume = (session: SessionId) =>
      Effect.flatMap(openRunOf(session), (open) =>
        open.start === undefined
          ? Effect.void
          : offer({ session, start: open.start, resume: true }),
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logError("the loop could not resume the session's open run", cause),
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
    );
    return { recovered, recover };
  });
