import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { readLimit, FileViewProps } from "./schemas.ts";
import { sizeText } from "./ui/size.ts";
import {
  type FileOf,
  FileOnDisk,
  foot,
  note,
  reads,
  ReadStatus,
  slowAfter,
  statusAfter,
  unconfirmedLine,
  unread,
  type ViewOf,
} from "./viewer-kit.ts";
import styles from "./ui/files.module.css";

export interface BytesShown {
  readonly file: FileOf;
  readonly data: Uint8Array;
}

const BytesMessage = UiSchema.TaggedEnum({
  Reading: {},
  Loaded: { file: FileOnDisk, data: Schema.Uint8Array, kept: Schema.Boolean },
  Checked: {},
  Slow: {},
  Offline: {},
  Failed: { message: Schema.String },
});

const reading = (file: FileOf) =>
  reads(file, file.size, "bytes").pipe(
    Stream.map((read) => {
      switch (read._tag) {
        case "Got":
          return BytesMessage.Loaded({ file, data: read.data, kept: read.kept });
        case "Checked":
          return BytesMessage.Checked();
        case "Failed":
          return BytesMessage.Failed({ message: read.message });
        case "Offline":
          return BytesMessage.Offline();
        case "Reading":
          return BytesMessage.Reading();
      }
    }),
  );

export const bytes = <R = never>(
  view: ViewOf<BytesShown, R>,
  options?: { readonly noun?: string },
) =>
  Html.component({
    name: "FileBytes",
    props: FileViewProps,
    model: Schema.Struct({
      last: Schema.NullOr(Schema.Struct({ file: FileOnDisk, data: Schema.Uint8Array })),
      status: ReadStatus,
    }),
    message: BytesMessage,
  }).make({
    init: () => ({ last: null, status: unread }),
    update: {
      Reading: ($) => $.evolve({ status: (status) => statusAfter(status, { _tag: "Reading" }) }),
      Loaded: ($, { file, data, kept }) =>
        kept && $.model.last?.file.path === file.path
          ? $.model
          : $.evolve({
              last: () => ({ file, data }),
              status: (status) => statusAfter(status, { _tag: "Got", kept }),
            }),
      Checked: ($) => $.evolve({ status: (status) => statusAfter(status, { _tag: "Checked" }) }),
      Slow: ($) => $.evolve({ status: (status) => statusAfter(status, { _tag: "Slow" }) }),
      Offline: ($) => $.evolve({ status: (status) => statusAfter(status, { _tag: "Offline" }) }),
      Failed: ($, { message }) =>
        $.evolve({ status: (status) => statusAfter(status, { _tag: "Failed", message }) }),
    },
    subscriptions: ({ props: { file } }) =>
      file.kind === "file" && file.size <= readLimit
        ? [
            Subscription.make("bytes", [file.path, file.version], () => reading(file)),
            Subscription.make("slow", [file.path, file.version], () =>
              Stream.map(slowAfter, () => BytesMessage.Slow()),
            ),
          ]
        : [],
    view: (h, { last, status }) => {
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
      const { problem } = status;
      const footLine = kept === null ? null : unconfirmedLine(status);
      return h.div
        .class(styles.viewer)
        .attr("aria-busy", kept === null && problem === null ? "true" : "false")
        .children(
          kept === null &&
            problem !== null &&
            (problem.offline
              ? note(h, "status", "Available when connected to pico")
              : note(h, "alert", `The ${noun} could not be read: ${problem.message}`)),
          kept !== null && view(h, kept),
          footLine !== null && foot(h, footLine),
        );
    },
  });
