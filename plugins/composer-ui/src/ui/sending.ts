import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { type InputId, LoopApi } from "@usepico/loop/api";
import type { SessionId } from "@usepico/transcript/api";
import { Daemon, type Draft, type DraftImage, type DraftMessage, Drafts } from "@usepico/ui/client";
import { notAttached } from "./attaching.ts";
import { type FailedSend, failedSend, failedText } from "./draft.ts";
import type { makeStart } from "./starting.ts";
import type { makeUpload } from "./uploads.ts";

// Whether every message the user sent before this one has its answer.
const isNext = (session: SessionId, id: InputId) => (drafts: ReadonlyArray<Draft>) => {
  const messages = drafts.find((draft) => draft.session === session)?.messages ?? [];
  return messages
    .slice(
      0,
      messages.findIndex((message) => message.id === id),
    )
    .every(({ state }) => state._tag !== "Sending");
};

const isStarted = (session: SessionId) => (drafts: ReadonlyArray<Draft>) =>
  !drafts.some((draft) => draft.session === session && draft.start !== null);

export const makeSend = (
  upload: Effect.Success<typeof makeUpload>,
  start: Effect.Success<typeof makeStart>,
) =>
  Effect.gen(function* () {
    const daemon = yield* Daemon;
    const drafts = yield* Drafts;
    const referencesOf = (session: SessionId, images: ReadonlyArray<DraftImage>) =>
      Effect.gen(function* () {
        const [references, failures] = yield* Effect.partition(
          images,
          (image) => Effect.mapError(upload(session, image), (failed) => ({ ...image, failed })),
          { concurrency: "unbounded" },
        );
        const [failure] = failures;
        if (failure === undefined) return references;
        const refused = failures.filter(({ failed }) => failed._tag === "Failed");
        return yield* Effect.fail(
          refused.length === 0
            ? failedSend(failure.failed)
            : {
                reason: refused
                  .map(({ name, failed }) => notAttached(name, failedText(failed)))
                  .join("; "),
                refused: refused.map(({ id }) => id),
              },
        );
      });
    return (
      session: SessionId,
      { id, text, images }: DraftMessage,
    ): Effect.Effect<void, FailedSend> =>
      Effect.gen(function* () {
        const adding = yield* drafts.all.pipe(
          Stream.filter(isStarted(session)),
          Stream.runHead,
          Effect.andThen(referencesOf(session, images)),
          Effect.forkChild({ startImmediately: true }),
        );
        yield* drafts.all.pipe(Stream.filter(isNext(session, id)), Stream.runHead);
        yield* start(session);
        const references = yield* Fiber.join(adding);
        const sent = yield* daemon
          .call(LoopApi.actions.send, {
            session,
            id,
            text,
            ...(references.length > 0 && { images: references }),
          })
          .pipe(Effect.mapError(failedSend));
        if (sent._tag === "NoSession")
          return yield* Effect.fail({ reason: `no session ${session}`, refused: [] });
      });
  });
