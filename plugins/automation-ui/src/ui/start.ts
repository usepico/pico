import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import { AutomationApi } from "@usepico/automation/api";
import { Daemon, type DaemonFailed, Tabs, UiPlugin } from "@usepico/ui/client";
import { newUlid } from "@usepico/ulid";
import { AutomationPage, ExecutionPage } from "../api.ts";
import { expired, noAutomation, notConnected } from "./form/form.ts";
import { placeAmongTabs } from "./open.ts";

const { actions } = AutomationApi;

const automationPage = AutomationPage[Feature.TypeId].name;
const executionPage = ExecutionPage[Feature.TypeId].name;

const failed = (error: DaemonFailed) =>
  new UiPlugin.CommandFailed({ message: error._tag === "Offline" ? notConnected : error.message });

// The ids of starts that got no answer, by automation, so that pressing again asks for the same execution,
// as the Start form does.
const retries = new Map<string, string>();

const propOf = (props: unknown, name: string) =>
  typeof props === "object" && props !== null && name in props
    ? (props as Record<string, unknown>)[name]
    : undefined;

export const startAutomation: UiPlugin.Command<"pico/automation-ui/start"> = {
  id: "pico/automation-ui/start",
  label: "Start automation",
  run: Effect.gen(function* () {
    const { all } = yield* Tabs;
    const { near } = Option.getOrThrow(yield* Stream.runHead(all));
    const from = near.find(
      (tab) => tab.feature === automationPage || tab.feature === executionPage,
    );
    if (from === undefined)
      return yield* new UiPlugin.CommandFailed({ message: "Open an automation to start it." });
    const daemon = yield* Daemon;
    const named = propOf(from.props, "automation");
    const automation =
      typeof named === "string"
        ? named
        : yield* daemon
            .call(actions.get, { execution: String(propOf(from.props, "execution")) })
            .pipe(
              Effect.mapError(failed),
              Effect.flatMap((execution) =>
                execution === null
                  ? Effect.fail(new UiPlugin.CommandFailed({ message: noAutomation }))
                  : Effect.succeed(execution.automation),
              ),
            );
    const page = {
      feature: automationPage,
      props: from.feature === automationPage ? from.props : { automation },
      where: "reuse",
      from,
    } as const;
    const id = retries.get(automation) ?? (yield* newUlid);
    retries.set(automation, id);
    const answer = yield* daemon
      .call(actions.start, { id, automation, payload: {} })
      .pipe(Effect.mapError(failed));
    if (retries.get(automation) === id) retries.delete(automation);
    switch (answer._tag) {
      case "Started":
      case "Duplicate":
        return {
          feature: executionPage,
          props: { execution: id },
          where: yield* placeAmongTabs,
          from,
          focus: true as const,
        };
      case "Expired":
        return yield* new UiPlugin.CommandFailed({ message: expired });
      case "NoAutomation":
        return yield* new UiPlugin.CommandFailed({ message: noAutomation });
      case "InvalidPayload":
        return { ...page, focus: true as const };
    }
  }),
};
