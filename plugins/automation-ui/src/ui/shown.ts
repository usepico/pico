import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import { Tabs } from "@usepico/ui/client";
import { AutomationPage, ExecutionPage } from "../api.ts";

// The automations and executions the window has a tab open for.
export const Shown = Schema.Struct({
  automations: Schema.Array(Schema.String),
  executions: Schema.Array(Schema.String),
});

export type Shown = typeof Shown.Type;

export const noneShown: Shown = { automations: [], executions: [] };

const propOf = (props: unknown, name: string) =>
  typeof props === "object" && props !== null && name in props
    ? (props as Record<string, unknown>)[name]
    : undefined;

export const shownTabs = Stream.unwrap(
  Effect.map(Effect.service(Tabs), ({ all }) =>
    all.pipe(
      Stream.map(({ near, others }): Shown => {
        const tabs = [...near, ...others];
        const named = (feature: string, prop: string) =>
          tabs
            .filter((tab) => tab.feature === feature)
            .map((tab) => propOf(tab.props, prop))
            .filter((value): value is string => typeof value === "string");
        return {
          automations: named(AutomationPage[Feature.TypeId].name, "automation"),
          executions: named(ExecutionPage[Feature.TypeId].name, "execution"),
        };
      }),
    ),
  ),
);
