import * as Schema from "effect/Schema";
import { AutomationApi } from "@usepico/automation/api";
import { JobId } from "@usepico/jobs/api";
import { Action, Plugin } from "@usepico/kernel-api";
import { SessionId } from "@usepico/transcript/api";
import { startTimeout } from "./limits.ts";
import { descriptions } from "./model-text.ts";

const Offset = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export const AutomationToolsApi = Plugin.api("pico/automation-tools", {
  actions: {
    list: Action.query({
      description: descriptions.list,
      output: Schema.Struct({
        automations: AutomationApi.actions.automations.output,
        text: Schema.String,
      }),
    }),
    start: Action.command({
      description: descriptions.start,
      timeout: startTimeout,
      input: Schema.Struct({
        automation: Schema.String.annotate({
          description: "Its name, such as acme/ci/check",
        }),
        payload: Schema.Json.annotate({ description: descriptions.payload }),
        session: SessionId.annotate({ description: descriptions.session }),
      }),
      output: Schema.Struct({ execution: JobId, text: Schema.String }),
    }),
    get: Action.query({
      description: descriptions.get,
      input: Schema.Struct({
        execution: Schema.String,
        offset: Schema.optionalKey(Offset.annotate({ description: descriptions.offset })),
      }),
      output: Schema.Struct({
        total: Schema.Int,
        next: Schema.NullOr(Schema.Int),
        text: Schema.String,
      }),
    }),
    cancel: Action.command({
      description: descriptions.cancel,
      input: Schema.Struct({ job: JobId }),
      output: Schema.Null,
    }),
  },
});
