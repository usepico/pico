import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Context from "effect/Context";
import * as Logger from "effect/Logger";
import type * as Workflow from "effect/workflow/Workflow";
import {
  Action,
  type HandlerServices,
  Hook,
  Hooks,
  type Kernel,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";
import { type SlotOptions, Slots } from "./slots.ts";
import { oneLineLimit } from "./text.ts";
import {
  type EngineServices,
  type PayloadSchema,
  type PlainSchema,
  Registration,
} from "./registration.ts";

export const listLimit = 100;
export const logLimit = { default: 100, max: 1000 };
export const lineLimit = 10_000;
export const defaultRetentionDays = 90;

export const Ulid = Schema.String.check(
  Schema.isPattern(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/u, {
    expected: "a ULID, 26 uppercase Crockford base32 characters starting with 0-7",
  }),
);

const EndStatus = Schema.Literals(["succeeded", "failed", "interrupted"]);
export type EndStatus = typeof EndStatus.Type;

const Status = Schema.Union([Schema.Literal("running"), EndStatus]);

const times = {
  started: Schema.Int.annotate({ description: "In epoch milliseconds" }),
  ended: Schema.NullOr(Schema.Int).annotate({
    description: "In epoch milliseconds; null while it is running",
  }),
};

const outcome = {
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

const Summary = Schema.Struct({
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

const Overview = Schema.Struct({
  automation: Schema.String,
  next: Schema.NullOr(Schema.Int).annotate({
    description:
      "The earliest next due time of its crons in epoch milliseconds, also when that run will be skipped; null without a cron",
  }),
  running: Schema.Array(Schema.Struct({ ...Summary.fields, doing: Doing })).annotate({
    description: "Every running execution of it, newest first, children too",
  }),
  last: Schema.NullOr(Summary).annotate({
    description: "The first execution that has ended in the order list has",
  }),
});

const Execution = Schema.Struct({
  ...Summary.fields,
  ...outcome,
  payload: Schema.Json,
  steps: Schema.Array(Step),
  slots: Schema.Array(Slot),
});
export type Execution = typeof Execution.Type;

const Followed = Schema.NullOr(
  Schema.Struct({
    ...Execution.fields,
    parentOf: Schema.NullOr(Ref).annotate({
      description: "The execution that started it; null when none did or it is deleted",
    }),
    children: Schema.Array(Summary).annotate({
      description: "The executions it started, oldest first",
    }),
    holders: Schema.Array(
      Schema.Struct({ group: Schema.String, executions: Schema.Array(Ref) }),
    ).annotate({
      description:
        "For each group it waits in a slot for, the other executions that hold a slot of that group now",
    }),
  }),
);

const Line = Schema.Struct({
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

const Started = Schema.TaggedStruct("Started", {});
const Duplicate = Schema.TaggedStruct("Duplicate", {});
const Expired = Schema.TaggedStruct("Expired", {});
const NoAutomation = Schema.TaggedStruct("NoAutomation", {});
const InvalidPayload = Schema.TaggedStruct("InvalidPayload", { message: Schema.String });
const Interrupting = Schema.TaggedStruct("Interrupting", {});
const AlreadyEnded = Schema.TaggedStruct("AlreadyEnded", { status: EndStatus });
const NotFound = Schema.TaggedStruct("NotFound", {});
const Ended = Schema.TaggedStruct("Ended", {
  status: EndStatus,
  result: outcome.result,
  error: outcome.error,
});
const TimedOut = Schema.TaggedStruct("TimedOut", {});

const Registered = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  payload: Schema.Record(Schema.String, Schema.Json).annotate({
    description: "The JSON Schema of the payload",
  }),
  crons: Schema.Array(Schema.String).annotate({ description: "Cron expressions" }),
});

export const AutomationApi = Plugin.api("pico/automation", {
  hooks: {
    define: Hook.define({
      description: [
        "Runs once when pico starts, to collect the automations plugins register. Register with Automation.define in setup, which appends to the value; the value holds functions, since pico/automation runs the bodies.",
        "An automation is an Effect Workflow, its body, a description and its crons. The workflow's tag, <your plugin>/<name> such as acme/ci/check, is the automation's name. The description says what a run does, in a sentence or two; whoever starts an automation picks it by this.",
        "label, optional, turns the payload of an execution into what people see instead of its id, such as the repo and number of a pull request. It runs once when the execution is saved, for a start, a cron run and a child alike, and its text is kept with the execution. It must be quick and not fail: one that throws or answers no text leaves the label null and is logged, and whitespace only is null. The label is one line: runs of whitespace become one space, and a text over 200 characters is cut with … at the end.",
        "A second registration of a name, or a cron expression that does not parse or never comes due, is logged and refuses that registration; the others stand.",
        "The body runs as your plugin: it may call the actions of the plugins yours requires, and it reaches other plugins only through actions, except that it runs another automation as a child with that workflow's own execute.",
        "The body starts from the top again after a restart and after each wait for a DurableClock or a child. An Activity that finished then answers its saved result, found by its name, so do every effect in an Activity and give each a fixed name of its own.",
        "An Activity that was cut by a crash or a stop of pico runs again from its start, and may start a few times more while pico is stopping. One still running beside a wait that ends runs again too; put a long Activity in a child to keep it from that.",
        "A DurableClock wakes at the time it was set for, or when pico starts after it, up to half a second late.",
        "Automation.slot(name, { group, priority }, work) runs work while the execution holds a slot of the group, which all automations share. Call it in the body, not inside an Activity, and do what work does in Activities. A group has one slot, or as many as the setting groups of pico/automation gives it. Executions that find none free wait in line: the highest priority, an integer that is 0 by default, enters first, and equal ones enter in the order they asked. The wait is an Activity named wait for slot <name>, so give each slot of a body a name of its own and no Activity of yours that name.",
        "An execution that asks again, after a restart or in a retry, keeps its place, with the group and the priority it asked for first. One that is interrupted while it waits leaves the line, and so does one whose wait loses a race. A slot stays held through every step, wait and child in work and across a restart, and is given back when work succeeds. After a failure or an interrupt it stays held until the execution ends, so that the compensations of the steps in it run while it is held, and a retry enters it again at once. When the body goes on for long after a failure, catch it inside work. A compensation that runs after its slot was given back runs without it. An execution that asks for another slot of a group it holds or waits for may wait for itself, and so may one that waits in a slot for a child that asks for the same group.",
        "Log with Effect.log and its levels: pico/automation/log reads what the body, its Activities and its compensations logged, and it goes to pico's own log too. What an action they call logs is not kept with the execution. The body logs again when it starts again, and a line it logged before is not kept twice, so give a line the same text each time: one with the current time or a random value in it is kept again.",
        `An execution is deleted once it ended more days ago than the setting retentionDays of pico/automation says, ${defaultRetentionDays} by default, and so did every execution it called with execute and every one that called it. After that, execute with the same idempotency key runs the automation again.`,
        "While no plugin that is on registers an automation, its executions keep the slots they hold, also when they are interrupted, and those that wait for one are passed over and keep their place in the line.",
        "A cron counts in the machine's time zone, and its payload function gets the due time. It counts from when pico first sees it, so registering it does not run it at once. When pico was off at one or more due times since, it runs once, for the latest, when pico starts. A due time is skipped while the automation's cron run before it is still running.",
      ].join(" "),
      value: Schema.Array(Registration),
      onFailure: "skip",
    }),
  },
  actions: {
    automations: Action.define({
      description:
        "List the automations that plugins that are on register, with what start takes for each. A registration pico/automation refused is not in it. Waits until pico/automation has started, so a handler of pico/kernel/started must fork this call.",
      output: Schema.Array(Registered),
    }),
    start: Action.define({
      description:
        "Start an execution of an automation. id is a ULID you choose: starting an id again starts nothing and answers Duplicate, so starting it again after a restart is safe, and a new id runs the automation again also for the same payload. Answers Started once the execution is saved, without waiting for its end, which wait answers; Expired, starting nothing, for an id made no later than the id of an execution that was deleted, since it may have run and been deleted too; NoAutomation when no plugin that is on registers the automation; and InvalidPayload when the payload does not match the automation's payload schema. Waits until pico/automation has started, so a handler of pico/kernel/started must fork this call.",
      input: Schema.Struct({
        id: Ulid,
        automation: Schema.String.annotate({
          description: "The tag of its workflow, such as acme/ci/check",
        }),
        payload: Schema.Json,
      }),
      output: Schema.Union([Started, Duplicate, Expired, NoAutomation, InvalidPayload]),
    }),
    get: Action.define({
      description:
        "Read one execution with its payload, result and steps, or null when no execution has this id, as after an old one was deleted. A step is one attempt of an Activity; steps come in the order they first started. slots are those it waits for or holds now; each wait for a slot is also a step, named wait for slot <name>. An execution whose automation no plugin that is on registers stays running until the plugin is back.",
      input: Schema.Struct({ execution: Schema.String }),
      output: Schema.NullOr(Execution),
    }),
    list: Action.define({
      description: `List the ${listLimit} newest executions, newest first, of every automation or of one. Children are in the list, with the id of the execution that started them as parent. The id of a cron run is <automation>@<its due time>.`,
      input: Schema.Struct({ automation: Schema.optionalKey(Schema.String) }),
      output: Schema.Array(Summary),
    }),
    overview: Action.define({
      description:
        "Stream, for each automation that automations lists and in its order, when it runs next, which executions run now with what each does, and the last one that ended. It is what a page that lists automations shows. The first item is the current list; after a change to what it holds, or when a due time has passed, the next item is the whole new list. A reader that falls behind gets the newest list, not each list in between, and no item equals the one before it. The list is empty, and the stream stays open, while no automation is registered. Waits until pico/automation has started, so a handler of pico/kernel/started must fork this call.",
      stream: true,
      output: Schema.Array(Overview),
    }),
    watch: Action.define({
      description: `Stream the list that list answers for the same input. The first item is the current list; after an execution starts or ends or is deleted, the next item is the whole new list. A reader that falls behind gets the newest list, not each list in between, and no item equals the one before it. It stays open after an execution ends, and reads nothing while no plugin that is on registers an automation.`,
      stream: true,
      input: Schema.Struct({ automation: Schema.optionalKey(Schema.String) }),
      output: Schema.Array(Summary),
    }),
    follow: Action.define({
      description:
        "Stream what get answers for one execution, with the executions it started, the one that started it, and who holds the slots it waits for. It is what the page of one execution shows; tail streams its log. The first item is the current state; after each change to the execution, a step, a slot it waits for or holds, one of its children, or the holders of a group it waits in, the next item is the whole new state. A reader that falls behind gets the newest state, not each state in between, but two changes saved at once may share an item. No item equals the one before it. The state is null, with the stream still open, when no execution has the id, before it starts and after it is deleted; the stream also stays open after the execution ends.",
      stream: true,
      input: Schema.Struct({ execution: Schema.String }),
      output: Followed,
    }),
    tail: Action.define({
      description: `Stream the lines that log reads, from the first line, or the first after the seq after. Each item holds the lines saved since the one before it, oldest first, at most ${logLimit.max} of them; a reader that falls behind gets them in larger items, and none is dropped or given twice. No item is empty. Reconnect with after set to the seq of the last line you hold to go on from there. The stream stays open when there is no line yet, after the execution ends, and for an id no execution has, where lines come once one starts.`,
      stream: true,
      input: Schema.Struct({
        execution: Schema.String,
        after: Schema.optionalKey(Schema.Int),
      }),
      output: Schema.Array(Line),
    }),
    wait: Action.define({
      description:
        "Wait until an execution ends, and answer how: Ended with its status, result and error, at once when it has ended already. Answers TimedOut after timeout seconds, stopping nothing, and NotFound when no execution has this id. Repeat the same wait after TimedOut or a restart. An execution whose automation no plugin that is on registers does not end until the plugin is back.",
      input: Schema.Struct({
        execution: Schema.String,
        timeout: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 86_400 })).annotate({
          description: "Seconds to wait",
        }),
      }),
      output: Schema.Union([Ended, TimedOut, NotFound]),
    }),
    log: Action.define({
      description:
        "Read what the body and the steps of an execution logged, oldest first. after is an exclusive seq: to read on, pass the seq of the last line you hold; more says whether there are more lines now. A line is there within about a second, and those logged before the execution ended are there once it has, unless pico could not save them: those come once it can, or are lost when pico stops before or too many wait. A step that a crash cut logs again when it runs again, with the same attempt and a later time. An execution that does not exist reads as no lines.",
      input: Schema.Struct({
        execution: Schema.String,
        after: Schema.optionalKey(Schema.Int),
        limit: Schema.optionalKey(
          Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: logLimit.max })).annotate({
            description: `Defaults to ${logLimit.default}`,
          }),
        ),
      }),
      output: Schema.Struct({ lines: Schema.Array(Line), more: Schema.Boolean }),
    }),
    interrupt: Action.define({
      description:
        "Stop an execution and every execution it started, also indirectly, except those started detached, to undo a step, or by an execution that was deleted since. One of them that another execution waits for too is stopped as well, and that other execution then fails. Answers Interrupting once the request is saved, also when it was asked before, without waiting for the end: running steps are cut, the compensations of finished steps run, and the execution ends interrupted, after the cut steps have cleaned up and the stopped children it waits for have ended. One whose automation no plugin that is on registers stops when the plugin is back. An execution that ends before the request reaches it keeps that end. Answers AlreadyEnded and changes nothing for one that has ended, also when an execution it started still runs, which you interrupt by its own id.",
      input: Schema.Struct({ execution: Schema.String }),
      output: Schema.Union([Interrupting, AlreadyEnded, NotFound]),
    }),
  },
});

export interface Cron<Payload> {
  readonly expression: string;
  readonly payload: (at: Date) => Payload;
}

type PluginServices = HandlerServices | Kernel | Uses<string>;

const define = <
  Tag extends string,
  Payload extends PayloadSchema,
  Success extends PlainSchema,
  Error extends PlainSchema,
  R extends PluginServices | EngineServices | Workflow.Execution<Tag>,
>(
  workflow: Workflow.Workflow<Tag, Payload, Success, Error>,
  run: (
    payload: Payload["Type"],
    execution: string,
  ) => Effect.Effect<Success["Type"], Error["Type"], R>,
  options: {
    readonly description: string;
    readonly crons?: ReadonlyArray<Cron<Payload["Type"]>>;
    readonly label?: (payload: Payload["Type"]) => string;
  },
) =>
  Hooks.on(
    AutomationApi.hooks.define,
    (all) =>
      Effect.map(Effect.context<Extract<R, PluginServices>>(), (services) => {
        // Those of the engine, which keep what the body logs.
        const own = Context.omit(Logger.CurrentLoggers)(services);
        const registration = {
          workflow,
          run: (payload: object, execution: string) =>
            Effect.provideContext(run(payload, execution), own),
          description: options.description,
          crons: options.crons ?? [],
          ...(options.label === undefined ? {} : { label: options.label }),
        };
        return [...all, registration as unknown as Registration];
      }),
    { stage: "extend" },
  );

const slot = <A, E, R>(name: string, options: SlotOptions, work: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Slots, (slots) => slots.slot(name, options, work));

export const Automation = { define, slot };
