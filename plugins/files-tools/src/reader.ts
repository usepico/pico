import * as Schema from "effect/Schema";
import { ImageRef } from "@usepico/images/api";
import { ActionName } from "@usepico/kernel-api";

export const Reader = Schema.Struct({
  reads: Schema.String.annotate({
    description:
      "What the reader reads, in words the model sees after `Also reads:` in read's description, such as `PDF files, as text`",
  }),
  read: ActionName,
});
export type Reader = typeof Reader.Type;

export const ReaderInput = Schema.Struct({
  path: Schema.String.annotate({
    description:
      "The absolute path of a file or directory that exists; otherwise the text pico/files-tools/read was given, or the last reader answered, such as a URL or a file that is missing",
  }),
  raw: Schema.Boolean.annotate({
    description:
      "Answer the original of what path names, not a conversion. Never true for a file that exists, which pico/files-tools then reads itself",
  }),
  session: Schema.optionalKey(Schema.String),
});
export type ReaderInput = typeof ReaderInput.Type;

export const ReaderAnswer = Schema.NullOr(
  Schema.Union([
    Schema.Struct({
      path: Schema.String.annotate({
        description:
          "Read this instead: the absolute path of a file, or text another reader takes, such as a URL",
      }),
    }),
    Schema.Struct({ text: Schema.String, images: Schema.Array(ImageRef) }).annotate({
      description: "Images, and a line of text about them; text alone goes into a file",
    }),
  ]),
);
