import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { ImageRef } from "@usepico/images/api";
import { Image } from "@usepico/images-ui/api";
import { toolRunName, ToolRunInput } from "@usepico/tools/api";
import { icon, type IconName } from "@usepico/ui/client";
import { RowView, rowTypes, ToolContent, ToolLine, ToolView } from "../../api.ts";
import { textLine } from "../row-list.ts";
import { missingText, readsContent } from "../steps-content.ts";
import { argumentOf } from "./argument.ts";
import { ToolViewList } from "./views.ts";
import { ToggleMessage } from "../toggle.ts";
import styles from "../row-views.module.css";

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

const decodeCall = Schema.decodeUnknownOption(ToolCall);
const decodeRun = Schema.decodeUnknownOption(ToolRunInput);

const toolIcons: ReadonlyMap<string, IconName> = new Map([
  ["bash", "terminal"],
  ["read", "file-text"],
  ["edit", "pencil-line"],
  ["write", "file-plus"],
  ["fetch", "globe"],
]);

type Result = (typeof ToolCall)["Type"]["result"];

const resultFailed = (result: Result) => result?.failed === true && result.text !== undefined;

const resultText = (result: Result) => {
  if (result === null) return "No result yet";
  return resultFailed(result) ? `Failed: ${result.text}` : result.text;
};

// The blocks of an opened call: its input and result as text, and what else the result has.
const blocks = <M>(
  h: Html.H<M>,
  { name, input, result }: { name: string; input: Schema.Json | undefined; result: Result },
  missing: string,
) => [
  h.pre
    .class(styles.block, input === undefined && styles.missing)
    .attr("aria-label", "Input")
    .children(input === undefined ? missing : JSON.stringify(input, null, 2)),
  h.pre
    .class(
      styles.block,
      resultFailed(result) && styles.failed,
      resultText(result) === undefined && styles.missing,
    )
    .attr("aria-label", "Result")
    .children(resultText(result) ?? missing),
  ...(result?.images ?? []).map((image, index) =>
    Image.render(h, {
      key: `image ${index}`,
      props: { image, alt: `Image from ${name}` },
      fallback: () => h.p.class(styles.action).children("The image is not available"),
    }),
  ),
  result?.action !== undefined &&
    h.p.class(styles.action).attr("aria-label", "Action").children(h.code(result.action)),
  result?.output !== undefined &&
    h.pre
      .class(styles.block)
      .attr("aria-label", "Output")
      .children(JSON.stringify(result.output, null, 2)),
];

export const ToolContentView = Html.component({
  name: "ToolContent",
  props: ToolContent.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const { through, name, input, result } = h.props;
    const call =
      through === undefined ? { name, input } : { name: through.name, input: through.input };
    return h.div.class(styles.content).children(...blocks(h, { ...call, result }, ""));
  },
});

// The tool a call is drawn as: a call through tool_run is the inner tool, with its args as input.
const drawnAs = ({ name, input }: { name: string; input?: Schema.Json | undefined }) => {
  const inner =
    name === toolRunName && input !== undefined
      ? Option.getOrUndefined(decodeRun(input))
      : undefined;
  return inner === undefined
    ? { name, input, through: undefined }
    : {
        name: inner.name,
        input: inner.args,
        through: { name, ...(input !== undefined && { input }) },
      };
};

export const ToolCallView = Html.component({
  name: "ToolCallRow",
  props: RowView(rowTypes.toolCall).props,
  model: Schema.Struct({ open: Schema.Boolean }),
  message: ToggleMessage,
  reads: readsContent,
  queries: { views: { query: ToolViewList, args: () => ({}) } },
}).make({
  init: () => ({ open: false }),
  update: { Toggled: ($) => $.evolve({ open: (open) => !open }) },
  view: (h, model) => {
    const data = Option.getOrUndefined(decodeCall(h.props.row.data));
    if (data === undefined) return textLine(h, h.props.row);
    const { session } = h.props;
    const missing = missingText(h.reads.content);
    const argumentId = h.id("argument");
    const argument = argumentOf(data.input);
    const call = drawnAs(data);
    const type = AsyncResult.getOrElse(h.queries.views, () => []).find(
      ({ tool }) => tool === call.name,
    )?.type;
    const kind = [
      h.span
        .class(styles.kind)
        .children(icon(h, toolIcons.get(data.name) ?? "wrench", styles.icon)),
      h.b.children(data.name),
    ];
    const { result } = data;
    const drawn =
      call.input === undefined
        ? undefined
        : result === null
          ? { input: call.input, result }
          : result.text === undefined
            ? undefined
            : { input: call.input, result: { ...result, text: result.text } };
    return h.div.children(
      h.button
        .class(styles.step)
        .attrs({
          type: "button",
          "data-kind": "tool",
          "aria-label": data.name,
          "aria-describedby": argumentId,
        })
        .attr("aria-expanded", model.open ? "true" : "false")
        .on("click", ToggleMessage.Toggled())
        .children(
          ...(type === undefined
            ? [...kind, h.span.class(styles.argument).attr("id", argumentId).children(argument)]
            : [
                h.span.class(styles.slot).children(
                  ToolLine(type).render(h, {
                    key: "line",
                    props: {
                      session,
                      name: call.name,
                      ...(call.input !== undefined && { input: call.input }),
                      result,
                    },
                    fallback: () =>
                      h.span
                        .class(styles.slot)
                        .children(...kind, h.span.class(styles.argument).children(argument)),
                  }),
                ),
                h.span.class(styles.hidden).attr("id", argumentId).children(argument),
              ]),
          icon(h, "chevron-right", styles.icon, styles.chevron),
        ),
      model.open &&
        (type !== undefined && drawn !== undefined
          ? h.div.class(styles.detail).children(
              ToolView(type).render(h, {
                key: "view",
                props: {
                  session,
                  name: call.name,
                  ...drawn,
                  ...(call.through !== undefined && { through: call.through }),
                },
                fallback: () =>
                  h.div
                    .class(styles.content)
                    .children(
                      ...blocks(h, { name: data.name, input: data.input, result }, missing),
                    ),
              }),
            )
          : h.div
              .class(styles.detail, styles.content)
              .children(...blocks(h, { name: data.name, input: data.input, result }, missing))),
    );
  },
});
