import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as UiSchema from "effect/ui/UiSchema";
import { Copies, Daemon } from "@usepico/ui/client";
import { FilesUiApi } from "../../actions.ts";
import { ContentHash, readLimit, textLimit } from "../../schemas.ts";
import { hashOf, sha256 } from "./hash.ts";

export const readCases = {
  Reading: {},
  Got: { data: Schema.Uint8Array, hash: ContentHash, kept: Schema.Boolean },
  Checked: {},
  Offline: {},
  Failed: { message: Schema.String },
};

const ReadMessage = UiSchema.TaggedEnum(readCases);

const limits = { text: textLimit, bytes: readLimit } as const;

// A copy is written after the view has had time to draw the bytes, which a 20 MiB write would compete with.
const shownFirst = "250 millis";

// Pico's answer is the one that counts: a copy kept on this device is shown first, but only while nothing
// of this file is on screen, as what is on screen is what pico is asked about.
export const reading = (path: string, part: "text" | "bytes", screen: ContentHash | null) =>
  Stream.callback<typeof ReadMessage.Type, never, Daemon | Copies>((queue) =>
    Effect.gen(function* () {
      const daemon = yield* Daemon;
      const copies = yield* Copies;
      const began = yield* copies.begin;
      yield* Queue.offer(queue, ReadMessage.Reading());
      let known = screen ?? undefined;
      if (screen === null) {
        const kept = yield* copies.get(path, part);
        const hash = kept === null ? undefined : hashOf(kept.meta);
        if (kept !== null && hash !== undefined && (yield* sha256(kept.data)) === hash) {
          known = hash;
          yield* Queue.offer(queue, ReadMessage.Got({ data: kept.data, hash, kept: true }));
        }
      }
      const answer = yield* daemon
        .call(FilesUiApi.actions.read, {
          path,
          length: limits[part],
          ...(known === undefined ? {} : { known }),
        })
        .pipe(
          Effect.tapError((failed) =>
            Queue.offer(
              queue,
              failed._tag === "Offline"
                ? ReadMessage.Offline()
                : ReadMessage.Failed({ message: failed.message }),
            ),
          ),
          Effect.retry({
            while: ({ _tag }) => _tag === "Offline",
            schedule: Schedule.spaced("1 second"),
          }),
        );
      if (answer.data === undefined) return yield* Queue.offer(queue, ReadMessage.Checked());
      yield* Effect.forkDetach(
        Effect.sleep(shownFirst).pipe(
          Effect.andThen(copies.put(path, part, { meta: answer.hash, data: answer.data, began })),
        ),
      );
      yield* Queue.offer(
        queue,
        ReadMessage.Got({ data: answer.data, hash: answer.hash, kept: false }),
      );
    }).pipe(Effect.ignore),
  );
