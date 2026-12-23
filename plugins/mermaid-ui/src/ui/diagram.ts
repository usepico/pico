import DOMPurify from "dompurify";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Mount from "effect/ui/Mount";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { mount, PeleError } from "pele";
import { type Block, BlockData, BlockView, blockTypes } from "@usepico/markdown-ui/api";
import { diagramType } from "../api.ts";
import styles from "./diagram.module.css";

// Pele already escapes diagram text and filters links; this also keeps any link, image or foreign
// markup out of the window.
const sanitize = (svg: string) =>
  DOMPurify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ["a", "image", "foreignObject", "style"],
    FORBID_ATTR: ["href", "xlink:href", "src", "srcset"],
    RETURN_DOM_FRAGMENT: true,
  });

export const notDrawnLine = (error: unknown): string => {
  const [prefix, message] =
    error instanceof PeleError
      ? ["Diagram not drawn", error.message.replace(error.snippet, "")]
      : ["Diagram renderer failed", error instanceof Error ? error.message : String(error)];
  const detail = message
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .join(" ");
  return `${prefix}: ${detail}`;
};

const Message = UiSchema.TaggedEnum({ Failed: { text: Schema.String, line: Schema.String } });

// Draws the text, and each text the view gives it later, into the node; reports a text pele could
// not draw.
const DrawDiagram = Mount.makeStream(
  "DrawDiagram",
  { args: { text: Schema.String } },
  (node: Parameters<typeof mount>[0], { text }, changes) =>
    Stream.callback<typeof Message.Type>((failures) =>
      Effect.gen(function* () {
        let drawn = text;
        const options = {
          links: false,
          images: false,
          sanitize,
          onError: (error: unknown) =>
            Queue.offerUnsafe(failures, Message.Failed({ text: drawn, line: notDrawnLine(error) })),
        };
        const diagram = yield* Effect.acquireRelease(
          Effect.sync(() => mount(node, text, options)),
          (diagram) => Effect.sync(() => diagram.destroy()),
        );
        yield* Stream.runForEach(changes, (args) =>
          Effect.sync(() => {
            if (args.text === drawn) return;
            drawn = args.text;
            diagram.update(drawn, options);
          }),
        );
      }),
    ),
);

const codeOf = Schema.decodeUnknownOption(BlockData.code);

export const DiagramView = Html.component({
  name: "DiagramBlock",
  props: BlockView(diagramType).props,
  model: Schema.Struct({
    failed: Schema.NullOr(Schema.Struct({ text: Schema.String, line: Schema.String })),
  }),
  message: Message,
}).make({
  init: () => ({ failed: null }),
  update: { Failed: ($, failed) => $.evolve({ failed: () => failed }) },
  view: (h, { failed }) => {
    const block = h.props.block;
    const code = Option.getOrUndefined(codeOf(block.data));
    if (code === undefined)
      return h.p.class(styles.fallback).children(`${block.type}: ${JSON.stringify(block.data)}`);
    if (failed?.text !== code.text)
      return h.div
        .key("diagram")
        .class(styles.diagram)
        .attr("aria-label", "Diagram")
        .onMount(DrawDiagram({ text: code.text }));
    const asCode: Block = { ...block, type: blockTypes.code as Block["type"] };
    return h.div
      .key("not drawn")
      .class(styles.notDrawn)
      .children(
        BlockView(blockTypes.code).render(h, {
          key: "code",
          props: { block: asCode },
          fallback: () => h.pre.class(styles.fallback).children(code.text),
        }),
        h.p.class(styles.failure).attr("role", "alert").children(failed.line),
      );
  },
});
