import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Semaphore from "effect/Semaphore";
import { LoopApi } from "@usepico/loop/api";
import type { SessionId } from "@usepico/transcript/api";
import { Daemon, type DaemonFailed } from "@usepico/ui/client";
import { notAttached } from "./attaching.ts";
import type { FailedSend, Message } from "./draft.ts";
import { type Attachment, HeldImages } from "./held-images.ts";

const failedText = (failed: DaemonFailed) =>
  failed._tag === "Failed" ? failed.message : failed.reason;

const failedSend = (failed: DaemonFailed): FailedSend => ({
  reason: failedText(failed),
  refusedUrls: [],
});

export const makeSend = Effect.gen(function* () {
  const daemon = yield* Daemon;
  const held = yield* HeldImages;
  const turns = new Map<SessionId, Semaphore.Semaphore>();
  const turnOf = (session: SessionId) => {
    const turn = turns.get(session) ?? Semaphore.makeUnsafe(1);
    turns.set(session, turn);
    return turn;
  };
  const referencesOf = (session: SessionId, images: ReadonlyArray<Attachment>) =>
    Effect.gen(function* () {
      const [references, failures] = yield* Effect.partition(
        images,
        ({ name, url }) =>
          Effect.mapError(held.reference(session, url), (failed) => ({ name, url, failed })),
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
              refusedUrls: refused.map(({ url }) => url),
            },
      );
    });
  return (session: SessionId, { id, text, images }: Message): Effect.Effect<void, FailedSend> =>
    Effect.gen(function* () {
      const adding = yield* Effect.forkChild(referencesOf(session, images), {
        startImmediately: true,
      });
      yield* turnOf(session).withPermit(
        Effect.gen(function* () {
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
            return yield* Effect.fail({ reason: `no session ${session}`, refusedUrls: [] });
        }),
      );
    });
});
