import * as Schema from "effect/Schema";
import { oneLineLimit } from "./label/text.ts";

export const lineLimit = 10_000;

export const EndStatus = Schema.Literals(["succeeded", "failed", "interrupted"]);
export type EndStatus = typeof EndStatus.Type;

const Status = Schema.Union([Schema.Literal("running"), EndStatus]);

const times = {
  started: Schema.Int.annotate({ description: "In epoch milliseconds" }),
  ended: Schema.NullOr(Schema.Int).annotate({
    description: "In epoch milliseconds; null while it is running",
  }),
};

export const outcome = {
  status: Status,
  result: Schema.Json,
  error: Schema.Json.annotate({
    description:
      "Why it failed: the error its schema declares, or the message of any other failure; null when it did not fail",
  }),
  ...times,
};

const Step = Schema.Struct({ name: Schema.String, attempt: Schema.Int, ...outcome });
export type Step = typeof Step.Type;

const Slot = Schema.Struct({
  name: Schema.String,
  group: Schema.String,
  priority: Schema.Int,
  state: Schema.Literals(["waiting", "held"]),
  since: Schema.Int.annotate({
    description: "When it began to wait or to hold, in epoch milliseconds",
  }),
});
export type Slot = typeof Slot.Type;

export const Summary = Schema.Struct({
  id: Schema.String,
  automation: Schema.String,
  parent: Schema.NullOr(Schema.String),
  label: Schema.NullOr(Schema.String).annotate({
    description:
      "What people see instead of the id, made from the payload by the automation's label function when the execution was saved; null when it has none",
  }),
  status: Status,
  errorLine: Schema.NullOr(Schema.String).annotate({
    description: `Why it failed as one line of at most ${oneLineLimit} characters, cut with … when longer; null unless the status is failed. error has all of it`,
  }),
  ...times,
});
export type Summary = typeof Summary.Type;

const Ref = Schema.Struct({
  id: Schema.String,
  automation: Schema.String,
  label: Schema.NullOr(Schema.String),
});
export type Ref = typeof Ref.Type;

const Doing = Schema.NullOr(
  Schema.Union([
    Schema.TaggedStruct("WaitingForSlot", { group: Schema.String, since: Schema.Int }),
    Schema.TaggedStruct("RunningStep", { name: Schema.String, since: Schema.Int }),
    Schema.TaggedStruct("RunningChild", { ...Ref.fields, since: Schema.Int }),
  ]),
).annotate({
  description:
    "What a running execution does now, with since in epoch milliseconds: WaitingForSlot, else its newest RunningStep, else its newest RunningChild; null when it sleeps",
});

export const Crons = {
  crons: Schema.NullOr(Schema.Array(Schema.String)).annotate({
    description:
      "The cron expressions its crons function answered last, whether the crons are on or off; [] when it has none; null when they are not known: the function has not answered yet, or its last call failed, hung or answered an expression that does not parse or never comes due",
  }),
  cronsOn: Schema.Boolean.annotate({
    description:
      "Whether its crons start runs: the choice saved with set-crons, else the default its plugin registered",
  }),
};

export const Overview = Schema.Struct({
  automation: Schema.String,
  ...Crons,
  next: Schema.NullOr(Schema.Int).annotate({
    description:
      "The earliest next due time of its crons in epoch milliseconds, also when that run will be skipped; null when the crons are off, not known or none",
  }),
  running: Schema.Array(Schema.Struct({ ...Summary.fields, doing: Doing })).annotate({
    description: "Every running execution of it, newest first, children too",
  }),
  last: Schema.NullOr(Summary).annotate({
    description: "The first execution that has ended in the order list has",
  }),
});

export type Overview = typeof Overview.Type;
export type Running = Overview["running"][number];
export type Doing = Running["doing"];

export const Execution = Schema.Struct({
  ...Summary.fields,
  ...outcome,
  payload: Schema.Json,
  steps: Schema.Array(Step),
  slots: Schema.Array(Slot),
});
export type Execution = typeof Execution.Type;

export const Followed = Schema.NullOr(
  Schema.Struct({
    ...Execution.fields,
    startedBy: Schema.NullOr(Ref).annotate({
      description: "The execution that started it; null when none did or it is deleted",
    }),
    children: Schema.Array(Summary).annotate({
      description: "The executions it started, oldest first",
    }),
    holders: Schema.Array(
      Schema.Struct({ group: Schema.String, executions: Schema.Array(Ref) }),
    ).annotate({
      description:
        "For each group it waits in a slot for, the executions that hold a slot of that group now, itself too when it holds one",
    }),
  }),
);

export const Line = Schema.Struct({
  seq: Schema.Int,
  at: Schema.Int.annotate({ description: "In epoch milliseconds" }),
  level: Schema.Literals(["Trace", "Debug", "Info", "Warn", "Error", "Fatal"]),
  step: Schema.NullOr(Schema.String).annotate({
    description: "The name of the step that logged it; null for the body",
  }),
  attempt: Schema.NullOr(Schema.Int),
  text: Schema.String.annotate({
    description: `With the cause that was logged. Cut after ${lineLimit} characters, and then it says how many are missing`,
  }),
});
export type Line = typeof Line.Type;
