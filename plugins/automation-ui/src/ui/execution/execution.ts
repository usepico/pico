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
import { Followed, Lines, Notice, Overviews, Registry } from "../data.ts";
import { words } from "../marks.ts";
import { callout, header } from "./calls.ts";
import { commands, GiveBack, Interrupt } from "./commands.ts";
import {
  anchorAround,
  drawnMore,
  drawnOf,
  earlier,
  indexAt,
  isDrawn,
  markedIndex,
  newer,
  stepLines,
} from "./log.ts";
import { factsView, logHead, logView } from "./log-view.ts";
import {
  Anchor,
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
    // The seqs of the first and last line drawn once the user left the end of the log, which new lines do not
    // change. Null while the log follows its newest lines.
    anchor: Anchor,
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
    notice: { query: Notice, args: () => ({}) },
    overviews: { query: Overviews, args: () => ({}) },
    followed: { query: Followed, args: ({ props }) => ({ execution: props.execution }) },
    lines: { query: Lines, args: ({ props }) => ({ execution: props.execution }) },
  },
})
  .make({
    init: () => ({
      now: 0,
      only: null,
      anchor: null,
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
          anchor: () => null,
          cursor: () => null,
        }),
      ShownEarlier: ($) => {
        const lines = stepLines(linesOf($.queries.lines), $.model.only);
        return $.evolve({ anchor: (anchor) => earlier(lines, anchor) });
      },
      ShownLater: ($) => {
        const lines = stepLines(linesOf($.queries.lines), $.model.only);
        return $.evolve({ anchor: (anchor) => newer(lines, anchor) });
      },
      ShownNewest: ($) => $.evolve({ anchor: () => null }),
      ScrolledAway: ($, { first, last }) =>
        $.model.anchor === null ? $.evolve({ anchor: () => ({ first, last }) }) : $.model,
      ReachedEnd: ($) => {
        if ($.model.anchor === null) return $.model;
        const lines = stepLines(linesOf($.queries.lines), $.model.only);
        return lines.length - drawnOf(lines, $.model.anchor).end <= drawnMore
          ? $.evolve({ anchor: () => null })
          : $.evolve({ anchor: (anchor) => newer(lines, anchor) });
      },
      FocusedLog: ($, { seq }) => {
        const lines = stepLines(linesOf($.queries.lines), $.model.only);
        const line = lines.find((each) => each.seq === seq);
        return line === undefined || $.model.cursor !== null
          ? $.model
          : $.evolve({ cursor: () => ({ time: line.at, seq: line.seq }) });
      },
      KeyedLog: ($, { key }) => {
        const lines = stepLines(linesOf($.queries.lines), $.model.only);
        const drawn = drawnOf(lines, $.model.anchor);
        const current = markedIndex(lines, $.model.cursor);
        const last = lines.length - 1;
        const nth = {
          ArrowUp: current < 0 ? drawn.end - 1 : current - 1,
          ArrowDown: current < 0 ? drawn.start : current + 1,
          Home: 0,
          End: last,
        }[key];
        const line = nth === undefined ? undefined : lines[Math.min(last, Math.max(0, nth))];
        if (nth === undefined || line === undefined) return $.model;
        const at = Math.min(last, Math.max(0, nth));
        return $.evolve({
          cursor: () => ({ time: line.at, seq: line.seq }),
          anchor: (anchor) =>
            key === "End" ? null : isDrawn(drawn, at) ? anchor : anchorAround(lines, at),
        });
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
        const drawn = drawnOf(lines, $.model.anchor);
        return $.evolve({
          cursor: () => ({ time, seq }),
          anchor: (anchor) => (nth < 0 || isDrawn(drawn, nth) ? anchor : anchorAround(lines, nth)),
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
        return $.run(GiveBack.make({ payload: state.payload }));
      },
      GaveBack: ($, { handover }) => {
        const state = Option.getOrNull(AsyncResult.value($.queries.followed));
        return state === null
          ? $.model
          : $.run(
              Layout.open(
                AutomationPage,
                { automation: state.automation, handover },
                { where: "reuse" },
              ),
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
      h.div.class(styles.scroll).children(
        h.div.class(styles.page).children(
          away(h, h.queries.notice),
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
      ),
  })
  .pipe(commands);

// The page's clock is up to a second old, so an item that arrives can carry a later time than it has. Nothing is
// drawn after the clock, so the clock is never behind what the item says.
const latestOf = (state: State) =>
  Math.max(
    state.started,
    state.ended ?? 0,
    ...state.steps.flatMap(({ started, ended }) => [started, ended ?? 0]),
    ...state.children.flatMap(({ started, ended }) => [started, ended ?? 0]),
    ...state.slots.map(({ since }) => since),
  );

const stateView = (h: H, state: State, page: Model, around: Around) => {
  const model = { ...page, now: Math.max(page.now, latestOf(state)) };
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
