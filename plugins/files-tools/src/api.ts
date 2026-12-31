import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { ImageRef } from "@usepico/images/api";
import { Action, Hook, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { SessionId } from "@usepico/transcript/api";
import { editGrammarText, editText } from "./edit-text.ts";
import { answerLimit, outputLimit, readLimit } from "./limits.ts";
import { Reader } from "./reader.ts";
import { findText } from "./find/text.ts";

export { Reader, ReaderAnswer, ReaderInput } from "./reader.ts";

export const fileMention = "pico/files-tools/file";

export const isFileMentionId = (id: string) => id.startsWith("/");

const Where = {
  cwd: Schema.optionalKey(Schema.String),
  session: Schema.optionalKey(
    SessionId.annotate({
      description: "The session whose reads this call checks and records",
    }),
  ),
};

const pathForms = "Absolute, relative to the working directory, or starting with `~/`";
const FilePath = Schema.String.annotate({ description: pathForms });

// isInt's JSON Schema adds the safe-integer bounds, which pi-ai appends to what the model reads.
const PositiveInt = Schema.Number.check(
  Schema.isInt({ toJsonSchema: () => ({ type: "integer" }) }),
  Schema.isGreaterThanOrEqualTo(1),
);

const timeout = Duration.minutes(1);

export const findLimit = { default: 50, max: 200 } as const;

export const FileMatch = Schema.Struct({
  path: Schema.String.annotate({ description: "Absolute path" }),
  inside: Schema.String.annotate({
    description: "Path relative to the folder, with `/` separators",
  }),
  folder: Schema.Boolean,
  ranges: Schema.Array(Schema.Struct({ from: Schema.Int, to: Schema.Int })).annotate({
    description:
      "The parts of `inside` the query matched, as UTF-16 offsets from, to (exclusive), in the text as it is, whatever its Unicode form; empty for an empty query",
  }),
});

export const FilesToolsApi = Plugin.api("pico/files-tools", {
  actions: {
    read: Action.define({
      description: [
        "Read a file. Text lines show as `N:text` under a `[path#TAG]` header; `edit` takes both.",
        "Text converted from another format shows under `[path]`, without a tag, and cannot be edited.",
        `One call shows at most ${readLimit} lines and ${outputLimit} characters; continue with \`offset\` and \`limit\`.`,
      ].join(" "),
      timeout: Duration.sum(LoopApi.actions["plugins-on"].timeout, timeout),
      input: Schema.Struct({
        path: Schema.String.annotate({
          description: `${pathForms}; or anything \`Also reads:\` in this tool's description lists`,
        }),
        offset: Schema.optionalKey(PositiveInt.annotate({ description: "First line to show" })),
        limit: Schema.optionalKey(PositiveInt.annotate({ description: "Number of lines to show" })),
        raw: Schema.optionalKey(
          Schema.Boolean.annotate({
            description: "Show the original text, not a conversion of it",
          }),
        ),
        cwd: Where.cwd,
        session: Schema.optionalKey(
          SessionId.annotate({
            description:
              "The session whose reads this call records and whose readers it asks, and which keeps an image it reads and the conversion a later offset continues in; without one every reader is asked, an image fails, and each call converts again",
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
        Schema.Struct({ path: Schema.String, text: Schema.String }),
      ]),
    }),
    find: Action.define({
      description: findText,
      timeout: Duration.seconds(10),
      input: Schema.Struct({
        folder: Schema.String.annotate({ description: "Absolute path of the folder to search" }),
        query: Schema.String.annotate({
          description: "What the person typed after @; empty for the shallowest entries",
        }),
        limit: Schema.optionalKey(
          PositiveInt.check(Schema.isLessThanOrEqualTo(findLimit.max)).annotate({
            description: `At most this many matches; default ${findLimit.default}, at most ${findLimit.max}`,
          }),
        ),
      }),
      output: Schema.Struct({
        matches: Schema.Array(FileMatch),
        more: Schema.Boolean.annotate({ description: "There are more matches than `limit`" }),
        complete: Schema.Boolean.annotate({
          description:
            "False when a limit cut the list short, or the folder holds the home folder, whose protected folders are not entered",
        }),
      }),
    }),
    edit: Action.define({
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
    write: Action.define({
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
  hooks: {
    readers: Hook.define({
      description: `Runs for each pico/files-tools/read, except one that continues in an earlier conversion, and each time pico/tools collects the tools, to collect the readers, each of which reads something in place of pico/files-tools, such as a PDF, an image, a text file to convert or a URL; the value starts as an empty array. Only the readers of plugins that are on for the session, as pico/loop/plugins-on answers them, are asked and named to the model; a read without a session asks those of every plugin. Extend handlers append their own readers, and a later stage may reorder them. pico/files-tools/read asks the readers in order whether a path is theirs, and shows it as a text file when every one answers null. read names the action that answers: declare it with ReaderInput and ReaderAnswer of @usepico/files-tools/api, and with the timeout it needs, within the minute pico/files-tools/read has for its readers. It answers null for every path that is not its own, its own output included: after a path answer pico/files-tools/read asks every reader about the new path, from the first, and fails when one read gets more than ${answerLimit} path answers. A path in it that does not start with / is no file, so look for none in the daemon's working directory. To convert, write the text to a new file on each call and answer its path: pico/files-tools/read shows it page by page under the name it was given, and a later page continues in the same file, or asks the readers again when the file is gone. When the action fails, the read fails with its message, so name the path as the input has it; pico/files-tools puts the name read was given in its place. A handler that fails or runs past its timeout adds no reader.`,
      value: Schema.Array(Reader),
      onFailure: "skip",
    }),
  },
});
