import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { readLimit, FileViewProps } from "./schemas.ts";
import { sizeText } from "./ui/size.ts";
import { type FileOf, FileOnDisk, note, reads, type ViewOf } from "./viewer-kit.ts";
import styles from "./ui/files.module.css";

export interface BytesShown {
  readonly file: FileOf;
  readonly data: Uint8Array;
}

const BytesMessage = UiSchema.TaggedEnum({
  Reading: {},
  Loaded: { file: FileOnDisk, data: Schema.Uint8Array },
  Offline: {},
  Failed: { message: Schema.String },
});

export const bytes = <R = never>(
  view: ViewOf<BytesShown, R>,
  options?: { readonly noun?: string },
) =>
  Html.component({
    name: "FileBytes",
    props: FileViewProps,
    model: Schema.Struct({
      last: Schema.NullOr(Schema.Struct({ file: FileOnDisk, data: Schema.Uint8Array })),
      problem: Schema.NullOr(Schema.Struct({ offline: Schema.Boolean, message: Schema.String })),
    }),
    message: BytesMessage,
  }).make({
    init: () => ({ last: null, problem: null }),
    update: {
      Reading: ($) => $.evolve({ problem: () => null }),
      Loaded: ($, { file, data }) =>
        $.evolve({ last: () => ({ file, data }), problem: () => null }),
      Offline: ($) => $.evolve({ problem: () => ({ offline: true, message: "" }) }),
      Failed: ($, { message }) => $.evolve({ problem: () => ({ offline: false, message }) }),
    },
    subscriptions: ({ props: { file } }) =>
      file.kind === "file" && file.size <= readLimit
        ? [
            Subscription.make("bytes", [file.path, file.version], () =>
              reads(file, file.size).pipe(
                Stream.map((read) =>
                  read._tag === "Got"
                    ? BytesMessage.Loaded({ file, data: read.data })
                    : read._tag === "Failed"
                      ? BytesMessage.Failed({ message: read.message })
                      : read._tag === "Offline"
                        ? BytesMessage.Offline()
                        : BytesMessage.Reading(),
                ),
              ),
            ),
          ]
        : [],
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
          problem !== null &&
            (problem.offline
              ? note(h, "status", "Available when connected to pico")
              : note(h, "alert", `The ${noun} could not be read: ${problem.message}`)),
          kept !== null && view(h, kept),
        );
    },
  });
