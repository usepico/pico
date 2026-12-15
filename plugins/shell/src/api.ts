import * as Schema from "effect/Schema";
import { Action, Plugin } from "@pico/kernel-api";
import { JobId } from "@pico/plugin-jobs/api";
import { SessionId } from "@pico/plugin-transcript/api";
import { Ending } from "./ending.ts";
import { maxTimeout } from "./limits.ts";
import { absolutePath } from "./platform.ts";
import { runText, stopText } from "./model-text.ts";

export const ShellApi = Plugin.api("pico/shell", {
  actions: {
    run: Action.command({
      description: runText.description,
      input: Schema.Struct({
        command: Schema.String.annotate({ description: runText.command }),
        timeout: Schema.optionalKey(
          Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxTimeout })).annotate({
            description: runText.timeout,
          }),
        ),
        cwd: Schema.String.check(
          Schema.isPattern(absolutePath, { expected: "an absolute path" }),
        ).annotate({ description: runText.cwd }),
        session: Schema.optionalKey(SessionId.annotate({ description: runText.session })),
      }),
      output: Schema.Union([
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
      ]),
    }),
    stop: Action.command({
      description: stopText.description,
      input: Schema.Struct({ job: JobId }),
      output: Schema.TaggedStruct("Stopped", {}),
    }),
  },
});
