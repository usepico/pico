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

// Draws the diagram into the element while it lives, and reports why it could not, if it could not.
const DrawDiagram = Mount.makeStream(
  "DrawDiagram",
  { args: { text: Schema.String } },
  (node: Parameters<typeof mount>[0], { text }) =>
    Stream.callback<string>((failures) =>
      Effect.asVoid(
        Effect.acquireRelease(
          Effect.sync(() =>
            mount(node, text, {
              links: false,
              images: false,
              sanitize,
              onError: (error) => Queue.offerUnsafe(failures, notDrawnLine(error)),
            }),
          ),
          (diagram) => Effect.sync(() => diagram.destroy()),
        ),
      ),
    ),
);

const Message = UiSchema.TaggedEnum({ Failed: { text: Schema.String, line: Schema.String } });

const codeOf = Schema.decodeUnknownOption(BlockData.code);

// A diagram block's mermaid drawn as SVG, or, when pele cannot draw it, the fence as markdown-ui's
// code block with the reason below it.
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
        .onMount(
          DrawDiagram({ text: code.text }).pipe(
            Mount.map((line) => Message.Failed({ text: code.text, line })),
          ),
        );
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
