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

// The bytes a view was last given, with their hash.
export interface Screen {
  readonly hash: ContentHash;
  readonly data: Uint8Array;
}

const joined = (held: Screen, added: Uint8Array) => {
  const data = new Uint8Array(held.data.length + added.length);
  data.set(held.data);
  data.set(added, held.data.length);
  return data;
};

// Pico's answer is the one that counts: a copy kept on this device is shown first, but only while nothing
// of this file is on screen, as what is on screen is what pico is asked about. Pico sends only what was added
// to the bytes held, and a join that does not hash to pico's hash is discarded and read again in full.
export const reading = (path: string, part: "text" | "bytes", screen: Screen | null) =>
  Stream.callback<typeof ReadMessage.Type, never, Daemon | Copies>((queue) =>
    Effect.gen(function* () {
      const daemon = yield* Daemon;
      const copies = yield* Copies;
      const began = yield* copies.begin;
      yield* Queue.offer(queue, ReadMessage.Reading());
      let held = screen ?? undefined;
      if (screen === null) {
        const kept = yield* copies.get(path, part);
        const hash = kept === null ? undefined : hashOf(kept.meta);
        if (kept !== null && hash !== undefined && (yield* sha256(kept.data)) === hash) {
          held = { hash, data: kept.data };
          yield* Queue.offer(queue, ReadMessage.Got({ data: kept.data, hash, kept: true }));
        }
      }
      const ask = (base: Screen | undefined) =>
        daemon
          .call(FilesUiApi.actions.read, {
            path,
            length: limits[part],
            ...(base === undefined ? {} : { known: { hash: base.hash, length: base.data.length } }),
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
      let base = held;
      let shown: { readonly hash: ContentHash; readonly data: Uint8Array } | undefined;
      while (shown === undefined) {
        const answer = yield* ask(base);
        if (!("data" in answer)) return yield* Queue.offer(queue, ReadMessage.Checked());
        if (answer.from === 0) {
          shown = { hash: answer.hash, data: answer.data };
        } else {
          const data =
            base !== undefined && answer.from === base.data.length
              ? joined(base, answer.data)
              : undefined;
          if (data !== undefined && (yield* sha256(data)) === answer.hash)
            shown = { hash: answer.hash, data };
          else base = undefined;
        }
      }
      const { hash, data } = shown;
      yield* Effect.forkDetach(
        Effect.sleep(shownFirst).pipe(
          Effect.andThen(copies.put(path, part, { meta: hash, data, began })),
        ),
      );
      yield* Queue.offer(queue, ReadMessage.Got({ data, hash, kept: false }));
    }).pipe(Effect.ignore),
  );
