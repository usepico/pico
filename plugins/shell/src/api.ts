import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { JobId } from "@usepico/jobs/api";
import { SessionId } from "@usepico/transcript/api";
import { Ending } from "./ending.ts";
import { maxTimeout } from "./limits.ts";
import { absolutePath } from "./platform.ts";
import { resumeText, runText, stopText, tailText } from "./model-text.ts";

const commandInput = (timeout: string, title: string) => ({
  command: Schema.String,
  title: Schema.optionalKey(Schema.String.annotate({ description: title })),
  timeout: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxTimeout })).annotate({
      description: timeout,
    }),
  ),
  cwd: Schema.String.check(Schema.isPattern(absolutePath, { expected: "an absolute path" })),
});

const runOutput = Schema.Union([
  Schema.TaggedStruct("Done", {
    exit: Ending,
    output: Schema.String,
    cut: Schema.Boolean,
    log: Schema.optionalKey(Schema.String),
    text: Schema.String,
  }),
  Schema.TaggedStruct("Running", {
    job: JobId,
    output: Schema.String,
    log: Schema.String,
    text: Schema.String,
  }),
]);

export const ShellApi = Plugin.api("pico/shell", {
  actions: {
    run: Action.define({
      description: runText.description,
      input: Schema.Struct({
        ...commandInput(runText.timeout, runText.title),
        session: Schema.optionalKey(SessionId.annotate({ description: runText.session })),
        call: Schema.optionalKey(Schema.String.annotate({ description: runText.call })),
      }),
      output: runOutput,
    }),
    resume: Action.define({
      description: resumeText.description,
      input: Schema.Struct({
        ...commandInput(resumeText.timeout, resumeText.title),
        session: SessionId.annotate({ description: resumeText.session }),
        call: Schema.String.annotate({ description: resumeText.call }),
      }),
      output: runOutput,
    }),
    tail: Action.define({
      description: tailText.description,
      stream: true,
      input: Schema.Struct({ job: JobId }),
      output: Schema.Struct({
        command: Schema.optionalKey(Schema.String),
        lines: Schema.Array(Schema.String),
      }),
    }),
    stop: Action.define({
      description: stopText.description,
      input: Schema.Struct({ job: JobId }),
      output: Schema.TaggedStruct("Stopped", {}),
    }),
  },
});
