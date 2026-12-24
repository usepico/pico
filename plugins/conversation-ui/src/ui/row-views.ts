import * as Clock from "effect/Clock";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { ImageRef } from "@usepico/images/api";
import { Image } from "@usepico/images-ui/api";
import { Markdown } from "@usepico/markdown-ui/api";
import { Row, RowView, rowTypes } from "../api.ts";
import { workedLabel } from "../duration.ts";
import { textOf } from "../rows.ts";
import { HeldEntries, Request } from "./held-entries.ts";
import { RowListView, textLine } from "./row-list.ts";
import styles from "./row-views.module.css";

const RowProps = Schema.Struct({ row: Row });

const Text = Schema.Struct({ text: Schema.String });
const Thought = Schema.Struct({ text: Schema.optionalKey(Schema.String) });
const Steps = Schema.Struct({
  items: Schema.Array(Row),
  openedAt: Schema.Finite,
  closedAt: Schema.NullOr(Schema.Finite),
});
const ToolCall = Schema.Struct({
  name: Schema.String,
  input: Schema.optionalKey(Schema.Json),
  result: Schema.NullOr(
    Schema.Struct({
      failed: Schema.Boolean,
      text: Schema.optionalKey(Schema.String),
      images: Schema.optionalKey(Schema.Array(ImageRef)),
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
    Option.getOrUndefined(Schema.decodeOption(schema)(row.data)) as S["Type"] | undefined;

const textData = dataOf(Text);
const thoughtData = dataOf(Thought);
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

const Assistant = Html.component({
  name: "AssistantRow",
  props: RowProps,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const data = textData(h.props.row);
    if (data === undefined) return textLine(h, h.props.row);
    return h.div.attr("aria-label", "Agent").children(
      h.strong.class(styles.hidden).children("Agent"),
      Markdown.render(h, {
        key: "markdown",
        props: { text: data.text },
        fallback: () => h.p.class(styles.assistant).children(data.text),
      }),
    );
  },
});

const ContentMessage = UiSchema.TaggedEnum({
  Requested: { request: Schema.NullOr(Request) },
  Retried: {},
});

// Fetches the content of a steps row's entries while the row is open, also of those that join it
// meanwhile, and tells the rows inside it whether that content is on its way.
const StepsContent = Html.component({
  name: "StepsContent",
  props: Schema.Struct({ seqs: Row.fields.seqs }),
  model: Schema.Struct({ request: Schema.NullOr(Request), retries: Schema.Finite }),
  message: ContentMessage,
  shares: { value: ({ model }) => ({ loading: model.request?._tag === "Loading" }) },
}).make({
  init: () => ({ request: null, retries: 0 }),
  update: {
    Requested: ($, { request }) => $.evolve({ request }),
    Retried: ($) => $.evolve({ retries: (retries) => retries + 1 }),
  },
  subscriptions: ({ props, model }) => [
    Subscription.make("content", [model.retries, ...props.seqs], () =>
      Stream.unwrap(HeldEntries.useSync((held) => held.load(props.seqs))).pipe(
        Stream.map((request) => ContentMessage.Requested({ request })),
      ),
    ),
  ],
  parts: (p, model) => ({
    request: model.request,
    retry: p.part("button", (b) => b.attr("type", "button").on("click", ContentMessage.Retried())),
  }),
});

const readsContent = { content: { owner: StepsContent, optional: true } } as const;

const missingText = (content: { readonly loading: boolean } | undefined) =>
  content?.loading === true ? "Loading…" : "Not loaded";

const ToggleMessage = UiSchema.TaggedEnum({ Toggled: {} });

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
        .class(styles.toggle)
        .attr("type", "button")
        .attr("aria-expanded", model.open ? "true" : "false")
        .on("click", ToggleMessage.Toggled())
        .children("Thinking"),
      model.open &&
        h.p
          .class(styles.thought)
          .attr("aria-label", "Thought")
          .children(data.text ?? missingText(h.reads.content)),
    );
  },
});

type Result = (typeof ToolCall)["Type"]["result"];

const resultFailed = (result: Result) => result?.failed === true && result.text !== undefined;

const resultText = (result: Result) => {
  if (result === null) return "No result yet";
  return resultFailed(result) ? `Failed: ${result.text}` : result.text;
};

const ToolCallView = Html.component({
  name: "ToolCallRow",
  props: RowProps,
  model: Schema.Struct({ open: Schema.Boolean }),
  message: ToggleMessage,
  reads: readsContent,
}).make({
  init: () => ({ open: false }),
  update: { Toggled: ($) => $.evolve({ open: (open) => !open }) },
  view: (h, model) => {
    const data = toolCallData(h.props.row);
    if (data === undefined) return textLine(h, h.props.row);
    const missing = missingText(h.reads.content);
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
            .class(styles.block, data.input === undefined && styles.missing)
            .attr("aria-label", "Input")
            .children(data.input === undefined ? missing : JSON.stringify(data.input, null, 2)),
          h.pre
            .class(
              styles.block,
              resultFailed(data.result) && styles.failed,
              resultText(data.result) === undefined && styles.missing,
            )
            .attr("aria-label", "Result")
            .children(resultText(data.result) ?? missing),
          data.result?.images?.map((image, index) =>
            Image.render(h, {
              key: `image ${index}`,
              props: { image, alt: `Image from ${data.name}` },
              fallback: () => h.p.class(styles.action).children("The image is not available"),
            }),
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
        StepsContent(h, {
          key: "content",
          props: { seqs: h.props.row.seqs },
          view: ({ request, retry }) =>
            h.div
              .class(styles.steps)
              .children(
                RowListView(h, { key: "steps", props: { rows: data.items } }),
                request?._tag === "Offline" &&
                  h.p
                    .class(styles.action)
                    .attr("role", "status")
                    .children("Available when connected to pico"),
                request?._tag === "Failed" &&
                  h.div
                    .class(styles.problem)
                    .children(
                      h.p
                        .class(styles.failed)
                        .attr("role", "alert")
                        .children(`The content could not be loaded: ${request.message}`),
                      retry(h.button.class(styles.retry)).children("Retry"),
                    ),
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
