import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@pico/plugin-api";

export const JobId = Schema.NonEmptyString.pipe(Schema.brand("JobId"));
export type JobId = typeof JobId.Type;

export const JobView = Schema.Struct({
  id: JobId,
  state: Schema.Literals(["running", "ended"]),
  title: Schema.String,
});
export type JobView = typeof JobView.Type;

export const Job = Plugin.api("pico/job", {
  actions: {
    list: Action.query({
      description: "List this session's jobs.",
      expose: "eager",
      session: true,
      input: Schema.Struct({}),
      output: Schema.Array(JobView),
    }),
    cancel: Action.command({
      description:
        "Cancel one of this session's running jobs. Its report arrives as your next input.",
      expose: "eager",
      session: true,
      replaySafe: true,
      input: Schema.Struct({ id: JobId }),
      output: JobView,
    }),
    wait: Action.query({
      description: "Wait until this session's running jobs end, or until `seconds` pass.",
      session: true,
      input: Schema.Struct({ seconds: Schema.optionalKey(Schema.Int) }),
      output: Schema.Array(JobView),
    }),
    report: Action.command({
      description: "Write the report of every job that ended.",
      expose: "never",
      timeout: Duration.minutes(30),
      input: Schema.Struct({}),
      output: Schema.Struct({ reported: Schema.Int }),
    }),
  },
});
