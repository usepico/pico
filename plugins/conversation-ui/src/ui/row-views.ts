import * as Clock from "effect/Clock";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { SessionId } from "@usepico/transcript/api";
import { Markdown } from "@usepico/markdown-ui/api";
import { Row, RowView, rowTypes, ToolContent } from "../api.ts";
import { workedLabel } from "../duration.ts";
import { textOf } from "../rows.ts";
import { icon } from "@usepico/ui/client";
import { PausedIds, pausedIds } from "./paused/paused-ids.ts";
import { modelSwitchView } from "./model-switch.ts";
import { Notice } from "./notice/notice-row.ts";
import { rowsOf, textLine } from "./row-list.ts";
import { ToggleMessage } from "./toggle.ts";
import { ToolCallView, ToolContentView } from "./tool/call.ts";
import styles from "./row-views.module.css";
import { contentProblem, missingText, readsContent, StepsContent } from "./steps-content.ts";
import { User } from "./user-row.ts";

const RowProps = Schema.Struct({ session: SessionId, row: Row });

const Thought = Schema.Struct({ text: Schema.optionalKey(Schema.String) });
const Steps = Schema.Struct({
  items: Schema.Array(Row),
  openedAt: Schema.Finite,
  closedAt: Schema.NullOr(Schema.Finite),
  lastAt: Schema.Finite,
});
const RunEnd = Schema.Union([
  Schema.Struct({ end: Schema.Literal("Interrupted") }),
  Schema.Struct({ end: Schema.Literal("WaitingForUser") }),
  Schema.Struct({ end: Schema.Literal("Failed"), error: Schema.String }),
]);

const dataOf =
  <S extends Schema.Codec<unknown, unknown>>(schema: S) =>
  (row: Row) =>
    Option.getOrUndefined(Schema.decodeOption(schema)(row.data)) as S["Type"] | undefined;

const replyData = dataOf(Markdown.props);
const thoughtData = dataOf(Thought);
const stepsData = dataOf(Steps);
const runEndData = dataOf(RunEnd);

const Assistant = Html.component({
  name: "AssistantRow",
  props: RowProps,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const data = replyData(h.props.row);
    if (data === undefined) return textLine(h, h.props.row);
    return h.div.attr("aria-label", "Agent").children(
      h.strong.class(styles.hidden).children("Agent"),
      Markdown.render(h, {
        key: "markdown",
        props: data,
        fallback: () => h.p.class(styles.assistant).children(data.text),
      }),
    );
  },
});

const Thinking = Html.component({
  name: "ThinkingRow",
  props: RowProps,
  model: Schema.Struct({ open: Schema.Boolean }),
  message: ToggleMessage,
  reads: readsContent,
}).make({
  init: () => ({ open: false }),
  update: { Toggled: ($) => $.evolve({ open: (open) => !open }) },
  view: (h, model) => {
    const data = thoughtData(h.props.row);
    if (data === undefined) return textLine(h, h.props.row);
    return h.div.children(
      h.button
        .class(styles.step)
        .attrs({ type: "button", "data-kind": "thinking" })
        .attr("aria-expanded", model.open ? "true" : "false")
        .on("click", ToggleMessage.Toggled())
        .children(
          h.span.class(styles.kind).children(icon(h, "sparkle", styles.icon)),
          h.b.children("Thinking"),
          h.span.class(styles.argument),
          icon(h, "chevron-right", styles.icon, styles.chevron),
        ),
      model.open &&
        h.p
          .class(styles.thought)
          .attr("aria-label", "Thought")
          .children(data.text ?? missingText(h.reads.content)),
    );
  },
});

const isPaused = (
  result: AsyncResult.AsyncResult<ReadonlyArray<SessionId>, unknown>,
  session: SessionId,
) => Option.exists(AsyncResult.value(result), (ids) => ids.includes(session));

const StepsMessage = UiSchema.TaggedEnum({ Toggled: {}, Ticked: { now: Schema.Finite } });

const now = Stream.tick("1 second").pipe(
  Stream.mapEffect(() => Clock.currentTimeMillis),
  Stream.map((now) => StepsMessage.Ticked({ now })),
);

const StepsView = Html.component({
  name: "StepsRow",
  props: RowProps,
  model: Schema.Struct({ open: Schema.Boolean, now: Schema.Finite }),
  message: StepsMessage,
  queries: { paused: { query: PausedIds, args: () => ({}) } },
}).make({
  init: () => ({ open: false, now: 0 }),
  update: {
    Toggled: ($) => $.evolve({ open: (open) => !open }),
    Ticked: ($, { now }) => $.evolve({ now }),
  },
  subscriptions: ({ props }) => [
    stepsData(props.row)?.closedAt === null && Subscription.make("now", now),
  ],
  view: (h, model) => {
    const data = stepsData(h.props.row);
    if (data === undefined) return textLine(h, h.props.row);
    const paused = isPaused(h.queries.paused, h.props.session);
    return h.div.children(
      h.button
        .class(styles.toggle)
        .attr("type", "button")
        .attr("aria-expanded", model.open ? "true" : "false")
        .on("click", StepsMessage.Toggled())
        .children(
          workedLabel(data, model.now, paused),
          icon(h, "chevron-right", styles.icon, styles.chevron),
        ),
      model.open &&
        StepsContent(h, {
          key: "content",
          props: { seqs: h.props.row.seqs },
          view: ({ request, retry }) =>
            h.div
              .class(styles.steps)
              .children(
                rowsOf(h, "steps", h.props.session, data.items),
                contentProblem(h, request, retry),
              ),
        }),
    );
  },
});

const RunEndView = Html.component({
  name: "RunEndRow",
  props: RowProps,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const data = runEndData(h.props.row);
    const [tone, mark] =
      data?.end === "Failed"
        ? [styles.runFailed, "circle-alert" as const]
        : data?.end === "WaitingForUser"
          ? [styles.runWaiting, "clock" as const]
          : [styles.runQuiet, undefined];
    return h.p
      .class(styles.runEnd, tone)
      .attr("role", "status")
      .children(
        mark !== undefined && icon(h, mark, styles.icon),
        h.span.children(
          data === undefined
            ? textOf(h.props.row)
            : data.end === "Failed"
              ? `Failed: ${data.error}`
              : data.end === "WaitingForUser"
                ? "Waiting for you"
                : "Interrupted",
        ),
      );
  },
});

export const rowViews = [
  RowView(rowTypes.user).toLayer(User),
  RowView(rowTypes.assistant).toLayer(Assistant),
  RowView(rowTypes.steps).toLayer(StepsView).pipe(Layer.provide(pausedIds)),
  RowView(rowTypes.thinking).toLayer(Thinking),
  RowView(rowTypes.toolCall).toLayer(ToolCallView),
  ToolContent.toLayer(ToolContentView),
  modelSwitchView,
  RowView(rowTypes.notice).toLayer(Notice),
  RowView(rowTypes.runEnd).toLayer(RunEndView),
] as const;
