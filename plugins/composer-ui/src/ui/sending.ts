import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { type InputId, LoopApi } from "@usepico/loop/api";
import { RewindUiApi } from "@usepico/rewind-ui/api";
import { Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import {
  Daemon,
  type Draft,
  type DraftImage,
  type DraftMessage,
  Drafts,
  headOf,
} from "@usepico/ui/client";
import { notAttached } from "./attaching.ts";
import { type FailedSend, failedSend, failedText } from "./draft.ts";
import type { makeStart } from "./starting.ts";
import type { makeUpload } from "./uploads.ts";

// Whether every message the user sent before this one has its answer.
const isNext = (session: SessionId, id: InputId) => (drafts: ReadonlyArray<Draft>) => {
  const head = headOf(drafts, session);
  const messages = drafts.find((draft) => draft.session === head)?.messages ?? [];
  return messages
    .slice(
      0,
      messages.findIndex((message) => message.id === id),
    )
    .every(({ state }) => state._tag !== "Sending");
};

// The id the draft of session has once pico has its session, which the draft's moves may change.
const startedAs = (session: SessionId) => (drafts: ReadonlyArray<Draft>) => {
  const head = headOf(drafts, session);
  return drafts.some((draft) => draft.session === head && draft.start !== null) ? [] : [head];
};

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
      { id, text, images, replaces }: DraftMessage,
    ): Effect.Effect<void, FailedSend> =>
      Effect.gen(function* () {
        const adding = yield* drafts.all.pipe(
          Stream.flatMap((all) => Stream.fromIterable(startedAs(session)(all))),
          Stream.runHead,
          Effect.flatMap((head) =>
            referencesOf(
              Option.getOrElse(head, () => session),
              images,
            ),
          ),
          Effect.forkChild({ startImmediately: true }),
        );
        yield* drafts.all.pipe(Stream.filter(isNext(session, id)), Stream.runHead);
        const started = yield* start(session, true);
        const references = yield* Fiber.join(adding);
        if (replaces !== undefined) {
          const {
            entries: [edited, before],
          } = yield* daemon
            .call(TranscriptApi.actions.read, {
              session: started,
              before: Seq.make(replaces + 1),
              order: "desc",
              limit: 2,
            })
            .pipe(Effect.mapError(failedSend));
          const taken =
            edited?.seq !== replaces || before === undefined
              ? ({ _tag: "NotAPlace" } as const)
              : yield* daemon
                  .call(RewindUiApi.actions["take-back"], {
                    session: started,
                    id,
                    after: before.seq,
                  })
                  .pipe(Effect.mapError(failedSend));
          if (taken._tag === "NotAPlace")
            return yield* Effect.fail({
              reason: "the message to edit is no longer in the session",
              refused: [],
            });
          if (taken._tag === "NoSession")
            return yield* Effect.fail({ reason: `no session ${started}`, refused: [] });
        }
        const sent = yield* daemon
          .call(LoopApi.actions.send, {
            session: started,
            id,
            text,
            ...(references.length > 0 && { images: references }),
          })
          .pipe(Effect.mapError(failedSend));
        if (sent._tag === "NoSession")
          return yield* Effect.fail({ reason: `no session ${started}`, refused: [] });
      });
  });
