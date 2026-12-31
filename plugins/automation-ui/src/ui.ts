import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Feature from "effect/ui/Feature";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ActionName } from "@usepico/kernel-api";
import { MentionsUi } from "@usepico/mentions-ui/api";
import { PaletteUi } from "@usepico/palette-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { KeysUi } from "@usepico/keys-ui/api";
import {
  AutomationPage,
  Automations,
  automationMentionsType,
  automationsType,
  AutomationUi,
  ExecutionPage,
} from "./api.ts";
import { AutomationView } from "./ui/automation/automation.ts";
import { Followed, queries } from "./ui/data.ts";
import { ExecutionView } from "./ui/execution/execution.ts";
import { handover } from "./ui/handover.ts";
import { AutomationList } from "./ui/list.ts";
import { shortName } from "./ui/names.ts";
import { commands } from "./ui/open.ts";
import { claimAutomationMentions } from "./ui/mention/link.ts";
import { automationMentions } from "./ui/mention/mention.ts";
import { automationSource } from "./ui/palette.ts";
import { startAutomation } from "./ui/start.ts";
import { titleOf } from "./ui/runs.ts";

const automationsGroup = { type: ActionName.make(automationsType), title: "Automations" };

export default UiPlugin.define(AutomationUi, {
  features: Layer.mergeAll(
    Automations.toLayer(AutomationList),
    AutomationPage.toLayer(AutomationView),
    ExecutionPage.toLayer(ExecutionView),
    automationSource,
    automationMentions,
  ).pipe(Layer.provide([commands, queries, handover])),
  commands: [startAutomation],
  presets: [
    UiPlugin.preset({
      id: "pico/automation-ui/automations",
      label: "Automations",
      note: "Pick one to see its runs",
      sidebar: Automations,
      panels: { panel: "main" },
    }),
  ],
  hooks: [
    claimAutomationMentions,
    KeysUi.hooks.bindings.on("extend", (all) => [
      ...all,
      { key: "Mod+N", command: startAutomation.id, sidebar: Automations[Feature.TypeId].name },
    ]),
    MentionsUi.hooks.sources.on("extend", (all) => [
      ...all,
      { type: ActionName.make(automationMentionsType), title: "Automations", order: 4 },
    ]),
    PaletteUi.hooks.sources.on("extend", (all) => [automationsGroup, ...all]),
    PaletteUi.hooks["new-tab"].on("extend", (all) => [automationsGroup, ...all]),
  ],
  sidebars: [Automations],
  tabs: [Automations],
  titles: [
    UiPlugin.title(Automations, "Automations"),
    UiPlugin.title(AutomationPage, ({ automation }) => Stream.succeed(shortName(automation))),
    UiPlugin.title(ExecutionPage, ({ execution }) =>
      Followed.changes({ execution }).pipe(
        Stream.mapEffect((result) =>
          Effect.map(Clock.currentTimeMillis, (now) => {
            const state = Option.getOrNull(AsyncResult.value(result));
            return state === null ? "Execution" : titleOf(state, now);
          }),
        ),
        Stream.provide(queries),
      ),
    ),
  ],
});
