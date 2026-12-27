import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Subscription from "effect/ui/Subscription";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import { Layout } from "@usepico/ui/client";
import { AutomationPage, ExecutionPage } from "../../api.ts";
import styles from "../automation.module.css";
import { type Period, ticks } from "../clock.ts";
import { away, isConnected } from "../connection.ts";
import { Followed, Lines, Overviews, Registry } from "../data.ts";
import { words } from "../marks.ts";
import { callout, header } from "./calls.ts";
import { commands, GiveBack, Interrupt } from "./commands.ts";
import { drawnMore, indexAt, startOf, stepLines } from "./log.ts";
import { factsView, logHead, logView } from "./log-view.ts";
import {
  Box,
  type Around,
  Cursor,
  type H,
  linesOf,
  markOfState,
  Message,
  type Model,
  Pointed,
  type State,
} from "./message.ts";
import { scaleFor, traceView } from "./trace.ts";

export const ExecutionView = Html.component({
  name: "Execution",
  props: ExecutionPage.props,
  model: Schema.Struct({
    now: Schema.Int,
    // The step whose lines and result the page shows alone.
    only: Schema.NullOr(Schema.String),
    // The seq of the first line drawn once the user asked for earlier ones.
    from: Schema.NullOr(Schema.Int),
    // The time and the line the user points at, on the timeline or in the log.
    cursor: Cursor,
    lane: Box,
    // Stop was pressed once, and asks again.
    sure: Schema.Boolean,
    stopFailed: Schema.NullOr(Schema.String),
  }),
  message: Message,
  queries: {
    registry: { query: Registry, args: () => ({}) },
    overviews: { query: Overviews, args: () => ({}) },
    followed: { query: Followed, args: ({ props }) => ({ execution: props.execution }) },
    lines: { query: Lines, args: ({ props }) => ({ execution: props.execution }) },
  },
})
  .make({
    init: () => ({
      now: 0,
      only: null,
      from: null,
      cursor: null,
      lane: null,
      sure: false,
      stopFailed: null,
    }),
    update: {
      Ticked: ($, { now }) => $.evolve({ now }),
      PickedStep: ($, { step }) =>
        $.evolve({
          only: (only) => (only === step ? null : step),
          from: () => null,
          cursor: () => null,
        }),
      ShownEarlier: ($) => {
        const lines = stepLines(linesOf($.queries.lines), $.model.only);
        const start = startOf(lines, $.model.from);
        return $.evolve({ from: () => lines[Math.max(0, start - drawnMore)]?.seq ?? 0 });
      },
      EnteredTimeline: ($) =>
        $.run(
          HtmlCommand.measure(Pointed, (rect) =>
            Message.MeasuredLane({
              box: Option.match(rect, {
                onNone: () => null,
                onSome: ({ left, width }) => ({ left, width }),
              }),
            }),
          ),
        ),
      MeasuredLane: ($, { box }) => $.evolve({ lane: () => box }),
      PointedTimeline: ($, { x }) => {
        const { lane } = $.model;
        const state = Option.getOrNull(AsyncResult.value($.queries.followed));
        if (lane === null || state === null) return $.model;
        const percent = ((x - lane.left) / lane.width) * 100;
        if (percent < 0 || percent > 100) return $.evolve({ cursor: () => null });
        const time = Math.round(scaleFor(state, $.model.now).time(percent));
        const lines = stepLines(linesOf($.queries.lines), $.model.only);
        const nth = indexAt(lines, time);
        const seq = lines[nth]?.seq ?? null;
        const start = startOf(lines, $.model.from);
        return $.evolve({
          cursor: () => ({ time, seq }),
          from: (from) =>
            nth >= 0 && nth < start ? (lines[Math.max(0, nth - 20)]?.seq ?? 0) : from,
        });
      },
      PointedLine: ($, { seq, at }) => $.evolve({ cursor: () => ({ time: at, seq }) }),
      LeftPointer: ($) => $.evolve({ cursor: () => null }),
      OpenedExecution: ($, { execution, beside }) =>
        $.run(Layout.open(ExecutionPage, { execution }, { where: beside ? "beside" : "replace" })),
      OpenedAutomation: ($, { beside }) => {
        const state = Option.getOrNull(AsyncResult.value($.queries.followed));
        return state === null
          ? $.model
          : $.run(
              Layout.open(
                AutomationPage,
                { automation: state.automation },
                { where: beside ? "beside" : "reuse" },
              ),
            );
      },
      PressedStop: ($) => {
        if (!isConnected($.queries.registry)) return $.model;
        if (!$.model.sure) return $.evolve({ sure: () => true, stopFailed: () => null });
        return $.evolve({ sure: () => false }).run(
          Interrupt.make({ execution: $.props.execution }),
        );
      },
      Relented: ($) => $.evolve({ sure: () => false }),
      Interrupted: ($, { text }) => $.evolve({ stopFailed: () => text }),
      PressedAgain: ($) => {
        const state = Option.getOrNull(AsyncResult.value($.queries.followed));
        if (state === null || !isConnected($.queries.registry)) return $.model;
        return $.run(GiveBack.make({ automation: state.automation, payload: state.payload }));
      },
      GaveBack: ($) => {
        const state = Option.getOrNull(AsyncResult.value($.queries.followed));
        return state === null
          ? $.model
          : $.run(
              Layout.open(AutomationPage, { automation: state.automation }, { where: "reuse" }),
            );
      },
    },
    subscriptions: ({ model, queries }) => {
      const state = Option.getOrNull(AsyncResult.value(queries.followed));
      const period: Period | null =
        state !== null && state.status === "running" ? "1 second" : null;
      return [
        ...ticks(period, (now) => Message.Ticked({ now })),
        model.sure
          ? Subscription.make(
              "relent",
              Stream.fromEffect(Effect.sleep("4 seconds")).pipe(
                Stream.map(() => Message.Relented()),
              ),
            )
          : null,
      ];
    },
    view: (h, model) =>
      h.div.class(styles.page).children(
        away(h, h.queries.registry),
        AsyncResult.match(h.queries.followed, {
          onInitial: () => h.p.class(styles.muted).children("Loading…"),
          onFailure: () =>
            h.p
              .class(styles.alert)
              .attr("role", "alert")
              .children("The execution could not be read."),
          onSuccess: ({ value }) =>
            value === null
              ? h.p
                  .attr("role", "status")
                  .class(styles.muted)
                  .children(
                    "This execution is not there. It never existed, or pico has deleted it.",
                  )
              : stateView(h, value, model, {
                  lines: h.queries.lines,
                  running: Option.match(AsyncResult.value(h.queries.overviews), {
                    onNone: () => [],
                    onSome: (all) => all.flatMap(({ running }) => running),
                  }),
                  connected: isConnected(h.queries.registry),
                  registered:
                    AsyncResult.isSuccess(h.queries.registry) &&
                    h.queries.registry.value.automations.some(
                      ({ name }) => name === value.automation,
                    ),
                }),
        }),
      ),
  })
  .pipe(commands);

const stateView = (h: H, state: State, model: Model, around: Around) => {
  const { now } = model;
  const status = markOfState(state);
  return [
    h.p.key("status").class(styles.hidden).attr("role", "status").children(words[status]),
    ...header(h, state, status, model, around),
    callout(h, state, status, now, around),
    traceView(h, state, model),
    logHead(h, model, around),
    logView(h, state, model, around),
    factsView(h, state, model),
  ];
};
