import * as Effect from "effect/Effect";
import * as Struct from "effect/Struct";
import * as SynchronizedRef from "effect/SynchronizedRef";
import { type ImageRef, ImagesApi } from "@usepico/images/api";
import type { SessionId } from "@usepico/transcript/api";
import { Daemon, type DaemonFailed, type DraftImage, Drafts } from "@usepico/ui/client";
import { uploadable } from "./uploadable.ts";

// Adds an image of a draft to pico/images once, whoever asks for its reference, and again after a
// failure.
export const makeUpload = Effect.gen(function* () {
  const daemon = yield* Daemon;
  const drafts = yield* Drafts;
  const references = new WeakMap<
    DraftImage,
    SynchronizedRef.SynchronizedRef<ImageRef | undefined>
  >();
  return (session: SessionId, image: DraftImage) => {
    if (image.sent !== undefined) return Effect.succeed(image.sent);
    const reference =
      references.get(image) ?? SynchronizedRef.makeUnsafe<ImageRef | undefined>(undefined);
    references.set(image, reference);
    const add = drafts.image(session, image.id).pipe(
      Effect.flatMap(uploadable),
      Effect.flatMap((data) => daemon.call(ImagesApi.actions.add, { session, data })),
      // A call that pico stopped before it answered, as it does while it shuts down, is no refusal of the image.
      Effect.mapError((failed): DaemonFailed =>
        failed._tag === "Failed" && failed.mayHaveRun === true
          ? { _tag: "Offline", reason: failed.message, mayHaveRun: true }
          : failed,
      ),
      Effect.map(Struct.omit(["source"])),
    );
    return SynchronizedRef.modifyEffect(reference, (known) =>
      Effect.map(known === undefined ? add : Effect.succeed(known), (added) => [added, added]),
    );
  };
});
