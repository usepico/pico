import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { ImageRef } from "@usepico/images/api";
import { Action, Plugin } from "@usepico/kernel-api";
import { editGrammarText, editText } from "./edit-text.ts";
import { outputLimit, readLimit } from "./limits.ts";

const Where = {
  cwd: Schema.optionalKey(Schema.String),
  session: Schema.optionalKey(
    Schema.String.annotate({
      description: "The session whose reads this call checks and records",
    }),
  ),
};

const FilePath = Schema.String.annotate({
  description: "Absolute, relative to the working directory, or starting with `~/`",
});

// isInt's JSON Schema adds the safe-integer bounds, which pi-ai appends to what the model reads.
const PositiveInt = Schema.Number.check(
  Schema.isInt({ toJsonSchema: () => ({ type: "integer" }) }),
  Schema.isGreaterThanOrEqualTo(1),
);

const timeout = Duration.minutes(1);

export const FilesApi = Plugin.api("pico/files", {
  actions: {
    read: Action.query({
      description: [
        "Read a text file or an image. Text lines show as `N:text` under a `[path#TAG]` header; `edit` takes both.",
        `One call shows at most ${readLimit} lines and ${outputLimit} characters; continue with \`offset\` and \`limit\`.`,
        "A PNG, JPEG, GIF or WebP image comes back as an image.",
      ].join(" "),
      timeout,
      input: Schema.Struct({
        path: FilePath,
        offset: Schema.optionalKey(PositiveInt.annotate({ description: "First line to show" })),
        limit: Schema.optionalKey(PositiveInt.annotate({ description: "Number of lines to show" })),
        cwd: Where.cwd,
        session: Schema.optionalKey(
          Schema.String.annotate({
            description:
              "The session whose reads this call checks and records, and which keeps an image it reads; without one an image fails",
          }),
        ),
      }),
      output: Schema.Union([
        Schema.Struct({ path: Schema.String, tag: Schema.String, text: Schema.String }),
        Schema.Struct({
          path: Schema.String,
          text: Schema.String,
          images: Schema.Array(ImageRef),
        }),
      ]),
    }),
    edit: Action.command({
      description: editText,
      timeout,
      input: Schema.Struct({
        input: Schema.String.annotate({
          description: `Patch text in this Lark grammar:\n${editGrammarText}`,
        }),
        ...Where,
      }),
      output: Schema.Struct({
        path: Schema.String,
        tag: Schema.optionalKey(Schema.String),
        diff: Schema.String,
        text: Schema.String,
      }),
    }),
    write: Action.command({
      description: [
        "Create a file, or replace a whole file this session has read in full, with `content`; missing parent directories are created.",
        "Change part of an existing file with `edit`.",
      ].join(" "),
      timeout,
      input: Schema.Struct({
        path: FilePath,
        content: Schema.String.annotate({ description: "The whole new file content" }),
        ...Where,
      }),
      output: Schema.Struct({
        path: Schema.String,
        tag: Schema.String,
        created: Schema.Boolean,
        text: Schema.String,
      }),
    }),
  },
});
