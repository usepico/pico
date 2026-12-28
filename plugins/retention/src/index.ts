import * as Cron from "effect/Cron";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Activity from "effect/workflow/Activity";
import * as Workflow from "effect/workflow/Workflow";
import { type ActionFailed, Actions, Plugin } from "@usepico/kernel-api";
import { Automation, AutomationApi } from "@usepico/automation/api";
import { ScratchApi } from "@usepico/scratch/api";
import { Setting, SettingsApi } from "@usepico/settings/api";

const Days = Schema.Int.check(Schema.isGreaterThan(0));
const Deleted = Schema.Struct({ deleted: Schema.Int });
const Refused = Schema.Struct({ failed: Schema.String });

const switchNote =
  "It counts only once the crons of this automation are switched on, on the automation's page; saving it alone schedules nothing.";

const executionsCron = {
  key: "pico/retention/executionsCron",
  title: "When to delete old executions",
  description: `When the cleanup of old executions runs, as a cron expression of five fields such as "0 4 * * *" for 04:00 every day, in this machine's time zone. ${switchNote}`,
  schema: Schema.String,
  default: "0 4 * * *",
} as const;

const executionsDays = {
  key: "pico/retention/executionsDays",
  title: "Days to keep executions",
  description: `An execution that ended more than this many days ago is deleted by the cleanup that the cron starts. A cleanup started by hand uses the days it is given. ${switchNote}`,
  schema: Days,
  default: 90,
} as const;

const scratchCron = {
  key: "pico/retention/scratchCron",
  title: "When to delete old scratch directories",
  description: `When the cleanup of the scratch directories of archived sessions runs, as a cron expression of five fields such as "0 4 * * *" for 04:00 every day, in this machine's time zone. ${switchNote}`,
  schema: Schema.String,
  default: "0 4 * * *",
} as const;

const scratchDays = {
  key: "pico/retention/scratchDays",
  title: "Days to keep scratch directories",
  description: `The scratch directory of a session that has been archived for this many days is deleted by the cleanup that the cron starts. The session and its messages stay. A cleanup started by hand uses the days it is given. ${switchNote}`,
  schema: Days,
  default: 3,
} as const;

const problemOf = (expression: string) => {
  const parsed = Cron.parse(expression);
  if (parsed._tag === "Failure")
    return `"${expression}" is not a cron expression. Write five fields, such as "0 4 * * *" for 04:00 every day.`;
  try {
    Cron.next(parsed.success);
    return null;
  } catch {
    return `"${expression}" never comes due.`;
  }
};

const Executions = Workflow.make("pico/retention/executions", {
  payload: { days: Days },
  idempotencyKey: ({ days }) => `${days}`,
  success: Deleted,
  error: Schema.String,
});

const Scratch = Workflow.make("pico/retention/scratch", {
  payload: { days: Days },
  idempotencyKey: ({ days }) => `${days}`,
  success: Deleted,
  error: Schema.String,
});

// A failure inside an Activity ends the execution, so the Activity answers a failure of the owner as a
// value and the body fails with it. A call that pico cut because it is shutting down fails the same way
// and must not end the execution, which the next start finishes. The kernel stops answering calls
// before it stops the plugins, so when pico/automation answers no more, the shutdown comes next and
// interrupts the wait.
const cleanup = <R>(
  name: string,
  work: Effect.Effect<{ readonly deleted: number }, ActionFailed, R>,
) =>
  Effect.flatMap(
    Activity.make({
      name,
      success: Schema.Union([Deleted, Refused]),
      execute: work.pipe(
        Effect.catchTag("ActionFailed", (error) =>
          Effect.matchEffect(Actions.call(AutomationApi.actions.automations, {}), {
            onFailure: () => Effect.never,
            onSuccess: () => Effect.succeed({ failed: error.message }),
          }),
        ),
      ),
    }),
    (result) => ("failed" in result ? Effect.fail(result.failed) : Effect.succeed(result)),
  );

const RetentionApi = Plugin.api("pico/retention", {});

export const retention = Plugin.define(RetentionApi, {
  requires: [AutomationApi, ScratchApi, SettingsApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Setting.define(executionsCron);
      yield* Setting.define(executionsDays);
      yield* Setting.define(scratchCron);
      yield* Setting.define(scratchDays);
      yield* Setting.check(executionsCron, (value) => Effect.succeed(problemOf(value)));
      yield* Setting.check(scratchCron, (value) => Effect.succeed(problemOf(value)));
      yield* Automation.define(
        Executions,
        ({ days }) =>
          cleanup(
            "delete old executions",
            Effect.andThen(
              Effect.log(
                `Deleting the executions that ended more than ${days} days ago. When something is old enough, pico/automation waits 30 seconds before it deletes, so that a message Effect delivers late does not reach an execution that has the idempotency key of a deleted one; when nothing is old enough it answers at once.`,
              ),
              Actions.call(AutomationApi.actions.prune, { olderThanDays: days }),
            ),
          ),
        {
          description:
            "Deletes the executions of every automation that ended longer ago than the days in the payload, with their steps and logs, and answers { deleted }, how many it deleted. A Stop ends the run before the next execution. Start it only when the user asks for it. It runs by itself only when the user has switched its crons on. An execution stays while it runs and while an execution it called, or that called it, runs or ended more recently than that. A run that a crash cut counts only what its rerun deleted. Once an execution of this automation is deleted, the same idempotency key runs it again.",
          cronsOn: false,
          crons: () =>
            Effect.gen(function* () {
              const expression = yield* Setting.get(executionsCron);
              const days = yield* Setting.get(executionsDays);
              return [{ expression, payload: () => ({ days }) }];
            }),
        },
      );
      yield* Automation.define(
        Scratch,
        ({ days }) =>
          cleanup(
            "delete old scratch directories",
            Effect.gen(function* () {
              const { deleted, failed } = yield* Actions.call(ScratchApi.actions.prune, {
                archivedForDays: days,
              });
              if (failed > 0)
                yield* Effect.logWarning(
                  `${failed} scratch directories could not be deleted; the hourly cleanup of pico/scratch or the next run removes them`,
                );
              return { deleted };
            }),
          ),
        {
          description:
            "Deletes the scratch directories of the sessions that have been archived for at least the days in the payload, and answers { deleted }, how many it deleted. The sessions and their messages stay, and so does a session that was unarchived before the call decided on its directory. A directory it has begun to delete is deleted whole, also when the session is unarchived after that or a Stop ends the run; a Stop leaves the others. Start it only when the user asks for it. It runs by itself only when the user has switched its crons on. A directory it could not delete is logged and tried again by the hourly cleanup of pico/scratch. A run that a crash cut counts only what its rerun deleted. Once an execution of this automation is deleted, the same idempotency key runs it again.",
          cronsOn: false,
          crons: () =>
            Effect.gen(function* () {
              const expression = yield* Setting.get(scratchCron);
              const days = yield* Setting.get(scratchDays);
              return [{ expression, payload: () => ({ days }) }];
            }),
        },
      );
    }),
});

export default retention;
