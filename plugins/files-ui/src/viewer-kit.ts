import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as View from "effect/ui/View";
import type * as Html from "effect/ui/html/Html";
import { Copies, Daemon } from "@usepico/ui/client";
import { FilesUiApi } from "./actions.ts";
import { FileViewProps } from "./schemas.ts";
import { hashOf, sha256 } from "./ui/hash.ts";
import styles from "./ui/files.module.css";

export const FileOnDisk = FileViewProps.fields.file.members[1];

export type FileOf = Extract<(typeof FileViewProps.Type)["file"], { readonly kind: "file" }>;
export type FolderOf = Extract<(typeof FileViewProps.Type)["file"], { readonly kind: "directory" }>;

// The copy of a file a view keeps is one per reading, as the text view's first MiB and the whole file the
// bytes view gets are different bytes.
export type Reading = "text" | "bytes";

export type Read =
  | { readonly _tag: "Reading" }
  | { readonly _tag: "Offline" }
  | { readonly _tag: "Failed"; readonly message: string }
  | { readonly _tag: "Got"; readonly data: Uint8Array; readonly kept: boolean }
  | { readonly _tag: "Checked" };

// Shows the bytes this device kept at once, when it has them, and then what pico says about them: the same
// bytes confirmed with no new transfer, or the new ones, which take their place and are kept.
export const reads = (file: FileOf, length: number, reading: Reading) =>
  Stream.callback<Read, never, Daemon | Copies>((queue) =>
    Effect.gen(function* () {
      const daemon = yield* Daemon;
      const copies = yield* Copies;
      const readAt = yield* Clock.currentTimeMillis;
      yield* Queue.offer(queue, { _tag: "Reading" });
      if (length === 0)
        return yield* Queue.offer(queue, { _tag: "Got", data: new Uint8Array(), kept: false });
      const kept = yield* copies.get(file.path, reading);
      const known =
        kept !== null && (yield* sha256(kept.data)) === kept.meta ? hashOf(kept.meta) : undefined;
      if (kept !== null && known !== undefined)
        yield* Queue.offer(queue, { _tag: "Got", data: kept.data, kept: true });
      const answer = yield* daemon
        .call(FilesUiApi.actions.read, {
          path: file.path,
          length,
          ...(known === undefined ? {} : { known }),
        })
        .pipe(
          Effect.tapError((failed) =>
            Queue.offer(
              queue,
              failed._tag === "Offline"
                ? { _tag: "Offline" }
                : { _tag: "Failed", message: failed.message },
            ),
          ),
          Effect.retry({
            while: ({ _tag }) => _tag === "Offline",
            schedule: Schedule.spaced("1 second"),
          }),
        );
      if (answer.data === undefined) return yield* Queue.offer(queue, { _tag: "Checked" });
      yield* Queue.offer(queue, { _tag: "Got", data: answer.data, kept: false });
      const hash = yield* sha256(answer.data);
      if (hash === answer.hash)
        yield* Effect.forkDetach(
          copies.put(file.path, reading, { meta: hash, data: answer.data, readAt }),
        );
    }).pipe(Effect.ignore),
  );

export const note = <Msg>(h: Html.H<Msg>, role: "status" | "alert", text: string) =>
  h.p.class(styles.notice).attr("role", role).children(text);

export const foot = <Msg>(h: Html.H<Msg>, text: string) =>
  h.p.class(styles.foot).attr("role", "status").children(text);

// What a view's reads have told so far about the content it shows.
export const ReadStatus = Schema.Struct({
  confirmed: Schema.Boolean,
  slow: Schema.Boolean,
  problem: Schema.NullOr(Schema.Struct({ offline: Schema.Boolean, message: Schema.String })),
});
export type ReadStatus = typeof ReadStatus.Type;

export const unread: ReadStatus = { confirmed: false, slow: false, problem: null };

export type Heard =
  | Exclude<Read, { readonly _tag: "Got" }>
  | { readonly _tag: "Got"; readonly kept: boolean }
  | { readonly _tag: "Slow" };

export const statusAfter = (status: ReadStatus, read: Heard): ReadStatus => {
  switch (read._tag) {
    case "Reading":
      return { confirmed: false, slow: false, problem: null };
    case "Slow":
      return { ...status, slow: true };
    case "Got":
      return { confirmed: !read.kept, slow: status.slow, problem: null };
    case "Checked":
      return { ...status, confirmed: true, problem: null };
    case "Offline":
      return { ...status, problem: { offline: true, message: "" } };
    case "Failed":
      return { ...status, problem: { offline: false, message: read.message } };
  }
};

// The one line below shown content that is not known to be the file's current content, or null.
export const unconfirmedLine = ({ confirmed, slow, problem }: ReadStatus) =>
  problem !== null
    ? problem.offline
      ? "pico is not connected. This is the copy kept on this device and may not be the latest."
      : `This copy could not be checked: ${problem.message}. It may not be the latest.`
    : !confirmed && slow
      ? "Checking for a newer version…"
      : null;

export const slowAfter = Stream.fromEffect(Effect.sleep("1 second"));

export type ViewOf<Shown, R> = <Msg>(h: Html.H<Msg>, shown: Shown) => View.Content<Msg, R>;
