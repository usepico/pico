// Compiled by `bun run typecheck` and never run.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Activity from "effect/workflow/Activity";
import * as Workflow from "effect/workflow/Workflow";
import { Action, Actions, Plugin } from "@usepico/kernel-api";
import { Automation, AutomationApi } from "@usepico/automation/api";

const TodoApi = Plugin.api("acme/todo", {
  actions: { count: Action.define({ description: "Count the todos.", output: Schema.Int }) },
});
const NightlyApi = Plugin.api("acme/nightly", {});
const Nightly = Workflow.make("acme/nightly/count", {
  payload: { list: Schema.String },
  idempotencyKey: ({ list }) => list,
  success: Schema.Int,
});

const count = Activity.make({
  name: "count",
  success: Schema.Int,
  execute: Effect.orDie(Actions.call(TodoApi.actions.count, {})),
});

export const required = Plugin.define(NightlyApi, {
  requires: [AutomationApi, TodoApi],
  setup: () => Automation.define(Nightly, () => count, { description: "Counts the todos." }),
});

// @effect-diagnostics missingEffectContext:off
export const unrequired = Plugin.define(NightlyApi, {
  requires: [AutomationApi],
  // @ts-expect-error a body that calls an action of a plugin its own does not require
  setup: () => Automation.define(Nightly, () => count, { description: "Counts the todos." }),
});
// @effect-diagnostics missingEffectContext:error

export const wrongCron = Automation.define(Nightly, () => count, {
  description: "Counts the todos.",
  // @ts-expect-error a cron payload that does not match the workflow's
  crons: () => Effect.succeed([{ expression: "0 3 * * *", payload: () => ({ name: "today" }) }]),
});

export const slotted = Automation.define(
  Nightly,
  () => Automation.slot("count", { group: "lists" }, count),
  { description: "Counts the todos." },
);

// @ts-expect-error a body whose result does not match the workflow's
export const wrongResult = Automation.define(Nightly, () => Effect.succeed("three"), {
  description: "Counts the todos.",
});

// @ts-expect-error no description
export const undescribed = Automation.define(Nightly, () => count, {});
