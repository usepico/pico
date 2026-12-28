import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Activity from "effect/workflow/Activity";
import * as Workflow from "effect/workflow/Workflow";
import { Automation, AutomationApi } from "@usepico/automation/api";
import { Plugin } from "@usepico/kernel-api";

const Check = Workflow.make("acme/automations/check", {
  payload: { repo: Schema.String, pr: Schema.Int },
  idempotencyKey: ({ repo, pr }) => `${repo}#${pr}`,
});

const nap = (name: string) =>
  Activity.make({
    name,
    execute: Effect.sleep("60 seconds"),
  });

export default Plugin.define(Plugin.api("acme/automations", {}), {
  requires: [AutomationApi],
  setup: () =>
    Automation.define(
      Check,
      () => Effect.andThen(Effect.log("the checks run"), nap("wait for checks")),
      {
        description: "Waits for the checks of a pull request.",
        label: ({ repo, pr }) => `${repo}#${pr}`,
        crons: () =>
          Effect.succeed([
            { expression: "0 4 * * *", payload: () => ({ repo: "acme/shop", pr: 1 }) },
          ]),
      },
    ),
});
