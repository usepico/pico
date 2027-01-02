import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { ContentHash, FileViewProps, readLimit } from "./schemas.ts";
import { sizeText } from "./ui/size.ts";
import {
  Content,
  type ContentEvent,
  type FileOf,
  FileOnDisk,
  note,
  type ViewOf,
} from "./viewer-kit.ts";
import styles from "./ui/files.module.css";

export interface BytesShown {
  readonly file: FileOf;
  readonly data: Uint8Array;
  // The content hash of data, which differs between two readings with different bytes. A view keys what it
  // draws from data on it, as the file's version may be the one of other bytes.
  readonly hash: ContentHash;
  // The type of the view in the page of a file, for OwnPlace.
  readonly viewer: string | undefined;
}

const BytesMessage = UiSchema.TaggedEnum({
  Reading: {},
  Loaded: { file: FileOnDisk, data: Schema.Uint8Array, hash: ContentHash },
  Offline: {},
  Failed: { message: Schema.String },
});

const heard = (event: typeof ContentEvent.Type) => {
  switch (event._tag) {
    case "Reading":
      return BytesMessage.Reading();
    case "Got":
      return BytesMessage.Loaded({ file: event.file, data: event.data, hash: event.hash });
    case "Offline":
      return BytesMessage.Offline();
    case "Failed":
      return BytesMessage.Failed({ message: event.message });
  }
};

export const bytes = <R = never>(
  view: ViewOf<BytesShown, R>,
  options?: { readonly noun?: string },
) =>
  Html.component({
    name: "FileBytes",
    props: FileViewProps,
    model: Schema.Struct({
      last: Schema.NullOr(
        Schema.Struct({ file: FileOnDisk, data: Schema.Uint8Array, hash: ContentHash }),
      ),
      problem: Schema.NullOr(Schema.Struct({ offline: Schema.Boolean, message: Schema.String })),
    }),
    message: BytesMessage,
  }).make({
    init: () => ({ last: null, problem: null }),
    update: {
      Reading: ($) => $.evolve({ problem: () => null }),
      Loaded: ($, { file, data, hash }) =>
        $.evolve({ last: () => ({ file, data, hash }), problem: () => null }),
      Offline: ($) => $.evolve({ problem: () => ({ offline: true, message: "" }) }),
      Failed: ($, { message }) => $.evolve({ problem: () => ({ offline: false, message }) }),
    },
    view: (h, { last, problem }) => {
      const { file } = h.props;
      if (file.kind !== "file") return h.div;
      const noun = options?.noun ?? "file";
      if (file.size > readLimit)
        return note(
          h,
          "status",
          `This ${noun} is ${sizeText(file.size)}, more than ${sizeText(readLimit)}, so it is not shown.`,
        );
      const kept = last !== null && last.file.path === file.path ? last : null;
      return h.div
        .class(styles.viewer)
        .attr("aria-busy", kept === null && problem === null ? "true" : "false")
        .children(
          kept === null &&
            problem !== null &&
            (problem.offline
              ? note(h, "status", "Available when connected to pico")
              : note(h, "alert", `The ${noun} could not be read: ${problem.message}`)),
          kept !== null &&
            view(h, { file, data: kept.data, hash: kept.hash, viewer: h.props.viewer }),
          Content.render(h, {
            key: file.path,
            props: { file, reading: "bytes", over: true },
            onEmit: heard,
            fallback: () => h.span,
          }),
        );
    },
  });
