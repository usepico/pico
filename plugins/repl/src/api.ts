import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { SessionId } from "@usepico/transcript/api";
import { maxTimeout, replText } from "./model-text.ts";

export const ReplApi = Plugin.api("pico/repl", {
  actions: {
    run: Action.command({
      description: replText.description,
      timeout: Duration.hours(1),
      input: Schema.Struct({
        code: Schema.String.annotate({ description: replText.code }),
        reset: Schema.optionalKey(Schema.Boolean.annotate({ description: replText.reset })),
        timeout: Schema.optionalKey(
          Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxTimeout })).annotate({
            description: replText.timeout,
          }),
        ),
        cwd: Schema.String.annotate({ description: replText.cwd }),
        session: SessionId.annotate({ description: replText.session }),
      }),
      output: Schema.String,
    }),
  },
});
