// A plugin whose automation takes its crons from its own settings, as pico/retention will.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Workflow from "effect/workflow/Workflow";
import { Plugin } from "@usepico/kernel-api";
import { Automation, AutomationApi } from "@usepico/automation/api";
import { Setting, SettingsApi } from "@usepico/settings/api";

const cron = {
  key: "acme/scheduled/cron",
  title: "Cron",
  description: "When the cleaning runs.",
  schema: Schema.String,
  default: "0 3 * * *",
} as const;

const days = {
  key: "acme/scheduled/days",
  title: "Days",
  description: "How many days the cleaning keeps.",
  schema: Schema.Int,
  default: 2,
} as const;

const Clean = Workflow.make("acme/scheduled/clean", {
  payload: { days: Schema.Int },
  idempotencyKey: ({ days }) => `${days}`,
});

export const scheduled = Plugin.define(Plugin.api("acme/scheduled", {}), {
  requires: [SettingsApi, AutomationApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Setting.define(cron);
      yield* Setting.define(days);
      yield* Automation.define(Clean, () => Effect.void, {
        description: "Cleans for as many days as its setting says.",
        cronsOn: false,
        crons: () =>
          Effect.gen(function* () {
            const expression = yield* Setting.get(cron);
            const keep = yield* Setting.get(days);
            return [{ expression, payload: () => ({ days: keep }) }];
          }),
      });
    }),
});
