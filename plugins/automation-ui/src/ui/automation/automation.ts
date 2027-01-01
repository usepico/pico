import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Subscription from "effect/ui/Subscription";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import { Layout } from "@usepico/ui/client";
import { AutomationPage, ExecutionPage } from "../../api.ts";
import styles from "../automation.module.css";
import { type Period, ticks } from "../clock.ts";
import { away, isAway, isConnected, isListed } from "../connection.ts";
import { Executions, Notice, Overviews, Registry } from "../data.ts";
import { commands, SetCrons } from "./commands.ts";
import { executionsView } from "./executions.ts";
import { BarRef, Form, Message, StartRef, type H } from "./message.ts";
import { StartForm } from "../form/form.ts";
import { Handover } from "../handover.ts";
import { pluginOf, shortName } from "../names.ts";
import { PlaceExecution } from "../open.ts";
import type { Overview } from "../runs.ts";
import { icon } from "@usepico/ui/client";
import { noneShown, Shown, shownTabs } from "../shown.ts";
import { until, when } from "../time.ts";

export const AutomationView = Html.component({
  name: "Automation",
  props: AutomationPage.props,
  model: Schema.Struct({
    now: Schema.Int,
    shown: Shown,
    form: Form,
    // The executions of the folded lines that are open: a line stays open while one of them is in it.
    opened: Schema.Array(Schema.String),
    // The bar the pointer is over or that has the focus, and the one a Tab reaches.
    pointed: Schema.NullOr(Schema.String),
    reach: Schema.NullOr(Schema.String),
    // Why the last change of the switch for the crons did not go through.
    cronsFailed: Schema.NullOr(Schema.String),
  }),
  message: Message,
  queries: {
    registry: { query: Registry, args: () => ({}) },
    notice: { query: Notice, args: () => ({}) },
    overviews: { query: Overviews, args: () => ({}) },
    executions: { query: Executions, args: ({ props }) => ({ automation: props.automation }) },
  },
})
  .make({
    init: () => ({
      now: 0,
      shown: noneShown,
      form: null,
      opened: [],
      pointed: null,
      reach: null,
      cronsFailed: null,
    }),
    update: {
      Ticked: ($, { now }) => $.evolve({ now }),
      Shown: ($, { shown }) => $.evolve({ shown: () => shown }),
      OpenedForm: ($) =>
        $.model.form === null && isAway($.queries.registry)
          ? $.model
          : $.model.form === null
            ? $.evolve({ form: () => ({ no: 1, payload: null }) })
            : $.evolve({ form: () => null }).run(HtmlCommand.focus(StartRef, () => Component.noop)),
      HandedOver: ($, { payload }) =>
        $.evolve({ form: (form) => ({ no: (form?.no ?? 0) + 1, payload }) }),
      ClosedForm: ($) =>
        $.evolve({ form: () => null }).run(HtmlCommand.focus(StartRef, () => Component.noop)),
      StartedExecution: ($, { execution }) =>
        $.evolve({ form: () => null }).run(
          PlaceExecution.make({ where: "reuse" }).pipe(
            Command.map((where) => Message.PlacedExecution({ execution, where })),
          ),
        ),
      ClickedExecution: ($, { execution, where }) =>
        $.run(
          PlaceExecution.make({ where }).pipe(
            Command.map((placed) => Message.PlacedExecution({ execution, where: placed })),
          ),
        ),
      PlacedExecution: ($, { execution, where }) =>
        $.run(Layout.open(ExecutionPage, { execution }, { where })),
      ToggledFold: ($, { executions }) =>
        $.evolve({
          opened: (all) =>
            executions.some((id) => all.includes(id))
              ? all.filter((id) => !executions.includes(id))
              : [...all, ...executions],
        }),
      Pointed: ($, { execution }) => $.evolve({ pointed: execution }),
      Focused: ($, { execution }) => $.evolve({ pointed: execution, reach: execution }),
      SwitchedCrons: ($, { on }) =>
        isConnected($.queries.registry)
          ? $.evolve({ cronsFailed: () => null }).run(
              SetCrons.make({ automation: $.props.automation, on }),
            )
          : $.model,
      CronsSaved: ($, { text }) => $.evolve({ cronsFailed: () => text }),
      Moved: ($, { to }) =>
        $.evolve({ reach: to, pointed: to }).run(
          HtmlCommand.focus(BarRef.at(to), () => Component.noop),
        ),
    },
    subscriptions: ({ props, queries }) => {
      const listed = Option.getOrElse(AsyncResult.value(queries.executions), () => []);
      const overview = Option.getOrUndefined(AsyncResult.value(queries.overviews))?.find(
        ({ automation }) => automation === props.automation,
      );
      const period: Period | null = listed.some(({ status }) => status === "running")
        ? "1 second"
        : overview?.next != null
          ? "10 seconds"
          : null;
      return [
        ...ticks(period, (now) => Message.Ticked({ now })),
        Subscription.make("tabs", shownTabs.pipe(Stream.map((shown) => Message.Shown({ shown })))),
        Subscription.make("handover", props.handover ?? "", (id) =>
          Stream.unwrap(Handover.useSync((handover) => handover.taken(id))).pipe(
            Stream.map((payload) => Message.HandedOver({ payload })),
          ),
        ),
      ];
    },
    view: (h, model) => {
      const { automation } = h.props;
      const link = h.queries.registry;
      const registered = Option.flatMap(AsyncResult.value(link), ({ automations }) =>
        Option.fromNullishOr(automations.find(({ name }) => name === automation)),
      );
      const overview = Option.flatMap(AsyncResult.value(h.queries.overviews), (all) =>
        Option.fromNullishOr(all.find((each) => each.automation === automation)),
      );
      return h.div.class(styles.scroll).children(
        h.div.class(styles.page).children(
          away(h, h.queries.notice),
          h.header.class(styles.title).children(
            h.div.children(
              h.h2.children(h.span.children(`${pluginOf(automation)}/`), shortName(automation)),
              Option.isSome(registered) && h.p.children(registered.value.description),
            ),
            registered._tag === "Some" &&
              h.div.class(styles.acts).children(
                h.button
                  .ref(StartRef)
                  .class(styles.button)
                  .attrs({
                    type: "button",
                    "data-testid": "automation-ui/open-form",
                    "aria-expanded": model.form === null ? "false" : "true",
                    "aria-disabled": isConnected(link) ? "false" : "true",
                  })
                  .on("click", Message.OpenedForm())
                  .children(icon(h, "play", styles.icon), "Start"),
              ),
          ),
          isListed(link) &&
            registered._tag === "None" &&
            h.p
              .class(styles.muted)
              .attr("role", "status")
              .children(
                `Could not find automation ${automation}. Its plugin may be off, or it was removed.`,
              ),
          Option.isSome(registered) &&
            Option.isSome(overview) &&
            schedule(h, {
              overview: overview.value,
              now: model.now,
              connected: isConnected(link),
              failed: model.cronsFailed,
            }),
          model.form !== null &&
            h.div
              .key("form")
              .class(styles.formBox)
              .children(
                StartForm(h, {
                  key: `form-${model.form.no}`,
                  props: { automation, payload: model.form.payload },
                  onEmit: {
                    Started: ({ execution }) => Message.StartedExecution({ execution }),
                    Closed: () => Message.ClosedForm(),
                  },
                  fallback: () => h.p.class(styles.alert).children("The form is not available"),
                }),
              ),
          AsyncResult.match(h.queries.executions, {
            onInitial: () => h.p.class(styles.muted).children("Loading…"),
            onFailure: () =>
              h.p
                .class(styles.alert)
                .attr("role", "alert")
                .children("The executions could not be read."),
            onSuccess: ({ value }) => executionsView(h, value, overview, model),
          }),
        ),
      );
    },
  })
  .pipe(commands);

interface Schedule {
  readonly overview: Overview;
  readonly now: number;
  readonly connected: boolean;
  readonly failed: string | null;
}

const schedule = (h: H, { overview, now, connected, failed }: Schedule) => {
  const { crons, cronsOn, next } = overview;
  if (crons !== null && crons.length === 0)
    return h.div
      .class(styles.meta)
      .children(
        h.span.children(
          icon(h, "zap", styles.icon),
          "Starts when a session, another automation or you ask for it",
        ),
      );
  return h.div.class(styles.meta).children(
    crons === null
      ? h.span.children(
          icon(h, "clock", styles.icon),
          "The schedule could not be read, or is not known yet",
        )
      : [
          h.span.children(
            icon(h, "clock", styles.icon),
            crons.flatMap((cron, nth) => [nth > 0 && "and", h.code.children(cron)]),
          ),
          !cronsOn
            ? h.span.children("Scheduled runs are off")
            : next !== null &&
              h.span.children("Next ", h.b.children(when(next, now)), ` (${until(next, now)})`),
        ],
    h.label.class(styles.cronsSwitch).children(
      h.input
        .class(styles.switch)
        .attrs({
          type: "checkbox",
          role: "switch",
          "aria-disabled": connected ? "false" : "true",
        })
        .checked(cronsOn)
        .on("change", ({ checked }) => Message.SwitchedCrons({ on: checked })),
      "Scheduled runs",
    ),
    failed !== null && h.p.class(styles.alert).attr("role", "alert").children(failed),
  );
};
