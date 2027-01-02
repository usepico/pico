import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import * as UiSchema from "effect/ui/UiSchema";
import type * as View from "effect/ui/View";
import type * as Html from "effect/ui/html/Html";
import { ContentHash, FileOnDisk, type FileViewProps } from "./schemas.ts";
import { Counting, Reading } from "./ui/kept/reading.ts";
import styles from "./ui/files.module.css";

export { FileOnDisk };

// What the Content of a file reports to the view that renders it.
export const ContentEvent = UiSchema.TaggedEnum({
  Reading: {},
  Got: {
    file: FileOnDisk,
    data: Schema.Uint8Array,
    hash: ContentHash,
    // Where data starts in the file, whether it continues the bytes the view was given before, and which
    // reading it is of.
    offset: Schema.Int,
    joined: Schema.Boolean,
    reading: Reading,
  },
  Offline: {},
  Failed: { message: Schema.String },
  // A button of tools was pressed.
  Pressed: { id: Schema.String },
  // What pico counted for the count the Content was given.
  Counted: { offset: Schema.Int, hash: ContentHash, from: Schema.Int, breaks: Schema.Int },
});

// The bytes of one file for a view of pico/files-ui: it shows at once what this device kept the last time,
// asks pico to confirm them by content hash, reports the bytes to its parent with Got when they are new,
// and draws the one line that says the content on screen is not confirmed, or note when it is.
export class Content extends Feature.Service<Content>()("pico/files-ui/content", {
  props: Schema.Struct({
    file: FileOnDisk,
    reading: Reading,
    // The part of the file to read, for the reading "tail".
    window: Schema.optionalKey(Schema.Struct({ offset: Schema.Int, length: Schema.Int })),
    note: Schema.optionalKey(Schema.String),
    // The line breaks to count in the file before some bytes of it; Counted tells the result.
    count: Schema.optionalKey(Counting),
    // Buttons at the right end of the line, each with its name for a screen reader.
    tools: Schema.optionalKey(
      Schema.Array(Schema.Struct({ id: Schema.String, label: Schema.String, name: Schema.String })),
    ),
    over: Schema.optionalKey(Schema.Boolean),
  }),
  events: ContentEvent,
}) {}

export type FileOf = Extract<(typeof FileViewProps.Type)["file"], { readonly kind: "file" }>;
export type FolderOf = Extract<(typeof FileViewProps.Type)["file"], { readonly kind: "directory" }>;

export const note = <Msg>(h: Html.H<Msg>, role: "status" | "alert", text: string) =>
  h.p.class(styles.notice).attr("role", role).children(text);

export type ViewOf<Shown, R> = <Msg>(h: Html.H<Msg>, shown: Shown) => View.Content<Msg, R>;
