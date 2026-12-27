import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { UiPlugin } from "@usepico/ui/client";
import { AutomationPage, Automations, AutomationUi, ExecutionPage } from "./api.ts";
import { AutomationView } from "./ui/automation/automation.ts";
import { Followed, queries } from "./ui/data.ts";
import { ExecutionView } from "./ui/execution/execution.ts";
import { handover } from "./ui/handover.ts";
import { AutomationList } from "./ui/list.ts";
import { shortName } from "./ui/names.ts";
import { commands } from "./ui/open.ts";
import { titleOf } from "./ui/runs.ts";

export default UiPlugin.define(AutomationUi, {
  features: Layer.mergeAll(
    Automations.toLayer(AutomationList),
    AutomationPage.toLayer(AutomationView),
    ExecutionPage.toLayer(ExecutionView),
  ).pipe(Layer.provide([commands, queries, handover])),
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
