import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Layout } from "@usepico/ui/client";
import { AutomationPage, Automations, ExecutionPage } from "../api.ts";
import styles from "./automation.module.css";
import { type Period, ticks } from "./clock.ts";
import { Overviews } from "./data.ts";
import { mark } from "./marks.ts";
import { pluginOf, shortName } from "./names.ts";
import { PlaceExecution, placeOf, Where } from "./open.ts";
import { noneShown, Shown, shownTabs } from "./shown.ts";
import { doingText, markOf, nameOf, type Overview, type Running } from "./runs.ts";
import { length, until, when } from "./time.ts";

const Message = UiSchema.TaggedEnum({
  Ticked: { now: Schema.Int },
  Shown: { shown: Shown },
  ClickedAutomation: { automation: Schema.String, where: Where },
  ClickedExecution: { execution: Schema.String, where: Where },
  PlacedExecution: { execution: Schema.String, where: Where },
});

type H = Html.H<typeof Message.Type>;

const groupsOf = (overviews: ReadonlyArray<Overview>) => {
  const groups = new Map<string, Array<Overview>>();
  for (const overview of overviews) {
    const plugin = pluginOf(overview.automation);
    groups.set(plugin, [...(groups.get(plugin) ?? []), overview]);
  }
  return [...groups];
};

const row = (
  h: H,
  { automation, next, running, last }: Overview,
  now: number,
  shown: typeof Shown.Type,
) => {
  const own = running.filter(({ parent }) => parent === null);
  const failed = last?.status === "failed" && running.length === 0;
  return h.li.key(automation).children(
    h.button
      .class(styles.automationRow)
      .attrs({
        type: "button",
        ...(shown.automations.includes(automation) ? { "aria-current": "page" } : {}),
      })
      .on("click", (click) => {
        const where = placeOf(click);
        return where === undefined ? undefined : Message.ClickedAutomation({ automation, where });
      })
      .children(
        h.span
          .class(styles.automationLine)
          .children(
            mark(h, failed ? "failed" : running.length > 0 ? "running" : "none"),
            h.span.class(styles.name).children(shortName(automation)),
            next !== null && h.span.class(styles.due).children(until(next, now)),
          ),
        failed &&
          last !== null &&
          h.span
            .class(styles.note, styles.failure)
            .children(`Failed ${when(last.ended ?? last.started, now)}`),
      ),
    own.length > 0 &&
      h.div.class(styles.live).children(own.map((execution) => liveRow(h, execution, now, shown))),
  );
};

const liveRow = (h: H, execution: Running, now: number, shown: typeof Shown.Type) =>
  h.button
    .key(execution.id)
    .class(styles.liveRow)
    .attrs({
      type: "button",
      title: `${nameOf(execution, now)}: ${doingText(execution.doing)}`,
      ...(shown.executions.includes(execution.id) ? { "aria-current": "page" } : {}),
    })
    .on("click", (click) => {
      const where = placeOf(click);
      return where === undefined
        ? undefined
        : Message.ClickedExecution({ execution: execution.id, where });
    })
    .children(
      mark(h, markOf(execution)),
      h.span.class(styles.name).children(nameOf(execution, now)),
      h.time.children(length(now - execution.started)),
    );

export const AutomationList = Html.component({
  name: "AutomationList",
  props: Automations.props,
  model: Schema.Struct({ now: Schema.Int, shown: Shown }),
  message: Message,
  queries: {
    overviews: { query: Overviews, args: () => ({}) },
  },
}).make({
  init: () => ({ now: 0, shown: noneShown }),
  update: {
    Ticked: ($, { now }) => $.evolve({ now }),
    Shown: ($, { shown }) => $.evolve({ shown: () => shown }),
    ClickedAutomation: ($, { automation, where }) =>
      $.run(Layout.open(AutomationPage, { automation }, { where })),
    ClickedExecution: ($, { execution, where }) =>
      $.run(
        PlaceExecution.make({ where }).pipe(
          Command.map((placed) => Message.PlacedExecution({ execution, where: placed })),
        ),
      ),
    PlacedExecution: ($, { execution, where }) =>
      $.run(Layout.open(ExecutionPage, { execution }, { where })),
  },
  subscriptions: ({ queries }) => {
    const shown = Option.getOrElse(AsyncResult.value(queries.overviews), () => []);
    const period: Period | null = shown.some(({ running }) => running.length > 0)
      ? "1 second"
      : shown.some(({ next }) => next !== null)
        ? "10 seconds"
        : null;
    return [
      ...ticks(period, (now) => Message.Ticked({ now })),
      Subscription.make("tabs", shownTabs.pipe(Stream.map((shown) => Message.Shown({ shown })))),
    ];
  },
  view: (h, { now, shown }) =>
    h.nav
      .class(styles.side)
      .attr("aria-label", "Automations")
      .children(
        AsyncResult.match(h.queries.overviews, {
          onInitial: () => h.p.class(styles.muted).children("Loading…"),
          onFailure: ({ cause }) =>
            h.p
              .class(styles.alert)
              .attr("role", "alert")
              .children(`The automations could not be read: ${String(cause)}`),
          onSuccess: ({ value }) =>
            value.length === 0
              ? h.div
                  .class(styles.none)
                  .children(
                    h.b.children("No automation yet"),
                    h.span.children(
                      "A plugin adds one in its setup with ",
                      h.code.children("Automation.define"),
                      ".",
                    ),
                  )
              : groupsOf(value).map(([plugin, overviews]) =>
                  h.section
                    .key(plugin)
                    .class(styles.group)
                    .attr("aria-label", plugin)
                    .children(
                      h.h2.class(styles.plugin).children(plugin),
                      h.ul.children(overviews.map((overview) => row(h, overview, now, shown))),
                    ),
                ),
        }),
      ),
});
