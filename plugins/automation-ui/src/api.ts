import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import { Plugin } from "@usepico/kernel-api";
import { MentionSource } from "@usepico/mentions-ui/api";
import { PaletteSource } from "@usepico/palette-ui/api";
import { UiPlugin } from "@usepico/ui/client";

export const AutomationUiApi = Plugin.api("pico/automation-ui", {});

export class Automations extends Feature.Service<Automations>()("pico/automation-ui/automations", {
  props: Schema.Struct({}),
}) {}

export class AutomationPage extends Feature.Service<AutomationPage>()(
  "pico/automation-ui/automation",
  {
    props: Schema.Struct({
      automation: Schema.String,
      handover: Schema.optionalKey(Schema.String),
    }),
  },
) {}

export class ExecutionPage extends Feature.Service<ExecutionPage>()(
  "pico/automation-ui/execution",
  { props: Schema.Struct({ execution: Schema.String }) },
) {}

export const automationsType = "pico/automation-ui/automations";
export const automationMentionsType = "pico/automation-ui/automation-mentions";

export const AutomationUi = UiPlugin.api("pico/automation-ui", {
  features: [
    Automations,
    AutomationPage,
    ExecutionPage,
    PaletteSource(automationsType),
    MentionSource(automationMentionsType),
  ],
});
