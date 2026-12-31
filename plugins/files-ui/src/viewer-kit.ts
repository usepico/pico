import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import * as UiSchema from "effect/ui/UiSchema";
import type * as View from "effect/ui/View";
import type * as Html from "effect/ui/html/Html";
import { FileOnDisk, type FileViewProps } from "./schemas.ts";
import styles from "./ui/files.module.css";

export { FileOnDisk };

// What the Content of a file reports to the view that renders it.
export const ContentEvent = UiSchema.TaggedEnum({
  Reading: {},
  Got: { file: FileOnDisk, data: Schema.Uint8Array },
  Offline: {},
  Failed: { message: Schema.String },
});

// The bytes of one file for a view of pico/files-ui: it shows at once what this device kept the last time,
// asks pico to confirm them by content hash, reports the bytes to its parent with Got when they are new,
// and draws the one line that says the content on screen is not confirmed, or note when it is.
export class Content extends Feature.Service<Content>()("pico/files-ui/content", {
  props: Schema.Struct({
    file: FileOnDisk,
    reading: Schema.Literals(["text", "bytes"]),
    note: Schema.optionalKey(Schema.String),
    over: Schema.optionalKey(Schema.Boolean),
  }),
  events: ContentEvent,
}) {}

export type FileOf = Extract<(typeof FileViewProps.Type)["file"], { readonly kind: "file" }>;
export type FolderOf = Extract<(typeof FileViewProps.Type)["file"], { readonly kind: "directory" }>;

export const note = <Msg>(h: Html.H<Msg>, role: "status" | "alert", text: string) =>
  h.p.class(styles.notice).attr("role", role).children(text);

export const foot = <Msg>(h: Html.H<Msg>, text: string, over: boolean) =>
  h.p
    .class(over ? `${styles.foot} ${styles.over}` : styles.foot)
    .attr("role", "status")
    .children(text);

export type ViewOf<Shown, R> = <Msg>(h: Html.H<Msg>, shown: Shown) => View.Content<Msg, R>;
