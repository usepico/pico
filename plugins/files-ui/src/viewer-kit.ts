import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import type * as View from "effect/ui/View";
import type * as Html from "effect/ui/html/Html";
import { Daemon } from "@usepico/ui/client";
import { FilesUiApi } from "./actions.ts";
import { FileViewProps } from "./schemas.ts";
import styles from "./ui/files.module.css";

export const FileOnDisk = FileViewProps.fields.file.members[1];

export type FileOf = Extract<(typeof FileViewProps.Type)["file"], { readonly kind: "file" }>;
export type FolderOf = Extract<(typeof FileViewProps.Type)["file"], { readonly kind: "directory" }>;

export type Read =
  | { readonly _tag: "Reading" }
  | { readonly _tag: "Offline" }
  | { readonly _tag: "Failed"; readonly message: string }
  | { readonly _tag: "Got"; readonly data: Uint8Array };

export const reads = (file: FileOf, length: number) =>
  Stream.callback<Read, never, Daemon>((queue) =>
    Effect.gen(function* () {
      const daemon = yield* Daemon;
      yield* Queue.offer(queue, { _tag: "Reading" });
      if (length === 0) return yield* Queue.offer(queue, { _tag: "Got", data: new Uint8Array() });
      const { data } = yield* daemon
        .call(FilesUiApi.actions.read, { path: file.path, length })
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
      yield* Queue.offer(queue, { _tag: "Got", data });
    }).pipe(Effect.ignore),
  );

export const note = <Msg>(h: Html.H<Msg>, role: "status" | "alert", text: string) =>
  h.p.class(styles.notice).attr("role", role).children(text);

export type ViewOf<Shown, R> = <Msg>(h: Html.H<Msg>, shown: Shown) => View.Content<Msg, R>;
