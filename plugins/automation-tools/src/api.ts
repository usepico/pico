import * as Schema from "effect/Schema";
import { AutomationApi } from "@usepico/automation/api";
import { JobId } from "@usepico/jobs/api";
import { Action, Plugin } from "@usepico/kernel-api";
import { SessionId } from "@usepico/transcript/api";
import { startTimeout } from "./limits.ts";
import { describe } from "./model-text.ts";

const Offset = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export const AutomationToolsApi = Plugin.api("pico/automation-tools", {
  actions: {
    list: Action.query({
      description: describe.list,
      output: Schema.Struct({
        automations: AutomationApi.actions.automations.output,
        text: Schema.String,
      }),
    }),
    start: Action.command({
      description: describe.start,
      timeout: startTimeout,
      input: Schema.Struct({
        automation: Schema.String.annotate({
          description: "Its name, such as acme/ci/check",
        }),
        payload: Schema.Json.annotate({ description: describe.payload }),
        session: SessionId.annotate({ description: describe.session }),
      }),
      output: Schema.Struct({ execution: JobId, text: Schema.String }),
    }),
    get: Action.query({
      description: describe.get,
      input: Schema.Struct({
        execution: Schema.String,
        offset: Schema.optionalKey(Offset.annotate({ description: describe.offset })),
      }),
      output: Schema.Struct({
        total: Schema.Int,
        next: Schema.NullOr(Schema.Int),
        text: Schema.String,
      }),
    }),
    cancel: Action.command({
      description: describe.cancel,
      input: Schema.Struct({ job: JobId }),
      output: Schema.Null,
    }),
  },
});
