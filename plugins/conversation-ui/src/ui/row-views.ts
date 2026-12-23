import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Markdown } from "@usepico/markdown-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { Row, RowView, rowTypes } from "../api.ts";
import { workedLabel } from "../duration.ts";
import { textOf } from "../rows.ts";
import { RowListView, textLine } from "./row-list.ts";
import styles from "./row-views.module.css";

const RowProps = Schema.Struct({ row: Row });

const Text = Schema.Struct({ text: Schema.String });
const Steps = Schema.Struct({
  items: Schema.Array(Row),
  openedAt: Schema.Number,
  closedAt: Schema.NullOr(Schema.Number),
});
const ToolCall = Schema.Struct({
  name: Schema.String,
  input: Schema.Json,
  result: Schema.NullOr(
    Schema.Struct({
      failed: Schema.Boolean,
      text: Schema.String,
      action: Schema.optionalKey(Schema.String),
      output: Schema.optionalKey(Schema.Json),
    }),
  ),
});
const RunEnd = Schema.Union([
  Schema.Struct({ end: Schema.Literal("Interrupted") }),
  Schema.Struct({ end: Schema.Literal("Failed"), error: Schema.String }),
]);

const dataOf =
  <S extends Schema.Codec<unknown, unknown>>(schema: S) =>
  (row: Row) =>
    Option.getOrUndefined(Schema.decodeUnknownOption(schema)(row.data)) as S["Type"] | undefined;

const textData = dataOf(Text);
const stepsData = dataOf(Steps);
const toolCallData = dataOf(ToolCall);
const runEndData = dataOf(RunEnd);

const messageView =
  (label: string, box: string | undefined, text: string | undefined) =>
  (h: Html.H<never>, row: Row) => {
    const data = textData(row);
    return data === undefined
      ? textLine(h, row)
      : h.div
          .class(box)
          .attr("aria-label", label)
          .children(
            h.strong.class(styles.hidden).children(label),
            h.p.class(text).children(data.text),
          );
  };

const userView = messageView("User", styles.user, styles.bubble);

const User = Html.component({
  name: "UserRow",
  props: RowProps,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => userView(h, h.props.row),
});

const ProvidedMessage = UiSchema.TaggedEnum({ Provided: { markdown: Schema.Boolean } });

const markdownName = Markdown[Feature.TypeId].name;

// Feature.render fails the row when no plugin provides Markdown, as while pico/markdown-ui is off,
// so the reply then shows as plain text.
const markdownHere = Stream.fromEffect(
  Effect.map(UiPlugin.provided, (features) =>
    ProvidedMessage.Provided({ markdown: features.has(markdownName) }),
  ),
);

const Assistant = Html.component({
  name: "AssistantRow",
  props: RowProps,
  model: Schema.Struct({ markdown: Schema.NullOr(Schema.Boolean) }),
  message: ProvidedMessage,
}).make({
  init: () => ({ markdown: null }),
  update: { Provided: ($, { markdown }) => $.evolve({ markdown: () => markdown }) },
  subscriptions: () => [Subscription.make("provided", markdownHere)],
  view: (h, model) => {
    const data = textData(h.props.row);
    if (data === undefined) return textLine(h, h.props.row);
    const plain = () => h.p.class(styles.assistant).children(data.text);
    return h.div
      .attr("aria-label", "Agent")
      .children(
        h.strong.class(styles.hidden).children("Agent"),
        model.markdown === true
          ? Markdown.render(h, { key: "markdown", props: { text: data.text }, fallback: plain })
          : model.markdown === false && plain(),
      );
  },
});

const ToggleMessage = UiSchema.TaggedEnum({ Toggled: {} });

const Thinking = Html.component({
  name: "ThinkingRow",
  props: RowProps,
  model: Schema.Struct({ open: Schema.Boolean }),
  message: ToggleMessage,
}).make({
  init: () => ({ open: false }),
  update: { Toggled: ($) => $.evolve({ open: (open) => !open }) },
  view: (h, model) => {
    const data = textData(h.props.row);
    if (data === undefined) return textLine(h, h.props.row);
    return h.div.children(
      h.button
        .class(styles.toggle)
        .attr("type", "button")
        .attr("aria-expanded", model.open ? "true" : "false")
        .on("click", ToggleMessage.Toggled())
        .children("Thinking"),
      model.open && h.p.class(styles.thought).attr("aria-label", "Thought").children(data.text),
    );
  },
});

const ToolCallView = Html.component({
  name: "ToolCallRow",
  props: RowProps,
  model: Schema.Struct({ open: Schema.Boolean }),
  message: ToggleMessage,
}).make({
  init: () => ({ open: false }),
  update: { Toggled: ($) => $.evolve({ open: (open) => !open }) },
  view: (h, model) => {
    const data = toolCallData(h.props.row);
    if (data === undefined) return textLine(h, h.props.row);
    return h.div.children(
      h.button
        .class(styles.toggle, styles.tool)
        .attr("type", "button")
        .attr("aria-expanded", model.open ? "true" : "false")
        .on("click", ToggleMessage.Toggled())
        .children(data.name),
      model.open &&
        h.div.class(styles.detail).children(
          h.pre
            .class(styles.block)
            .attr("aria-label", "Input")
            .children(JSON.stringify(data.input, null, 2)),
          h.pre
            .class(styles.block, data.result?.failed === true && styles.failed)
            .attr("aria-label", "Result")
            .children(
              data.result === null
                ? "No result yet"
                : `${data.result.failed ? "Failed: " : ""}${data.result.text}`,
            ),
          data.result?.action !== undefined &&
            h.p
              .class(styles.action)
              .attr("aria-label", "Action")
              .children(h.code(data.result.action)),
          data.result?.output !== undefined &&
            h.pre
              .class(styles.block)
              .attr("aria-label", "Output")
              .children(JSON.stringify(data.result.output, null, 2)),
        ),
    );
  },
});

const StepsMessage = UiSchema.TaggedEnum({ Toggled: {}, Ticked: { now: Schema.Number } });

const now = Stream.tick("1 second").pipe(
  Stream.mapEffect(() => Clock.currentTimeMillis),
  Stream.map((now) => StepsMessage.Ticked({ now })),
);

const StepsView = Html.component({
  name: "StepsRow",
  props: RowProps,
  model: Schema.Struct({ open: Schema.Boolean, now: Schema.Number }),
  message: StepsMessage,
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
    return h.div.children(
      h.button
        .class(styles.toggle)
        .attr("type", "button")
        .attr("aria-expanded", model.open ? "true" : "false")
        .on("click", StepsMessage.Toggled())
        .children(workedLabel(data, model.now)),
      model.open &&
        h.div
          .class(styles.steps)
          .children(RowListView(h, { key: "steps", props: { rows: data.items } })),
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
    return h.p
      .class(styles.runEnd, data?.end === "Failed" && styles.runFailed)
      .attr("role", "status")
      .children(
        data === undefined
          ? textOf(h.props.row)
          : data.end === "Failed"
            ? `Failed: ${data.error}`
            : "Interrupted",
      );
  },
});

export const rowViews = [
  RowView(rowTypes.user).toLayer(User),
  RowView(rowTypes.assistant).toLayer(Assistant),
  RowView(rowTypes.steps).toLayer(StepsView),
  RowView(rowTypes.thinking).toLayer(Thinking),
  RowView(rowTypes.toolCall).toLayer(ToolCallView),
  RowView(rowTypes.runEnd).toLayer(RunEndView),
] as const;
