import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ActionName } from "@usepico/kernel-api";
import { type Block, BlockData, BlockView, blockTypes, MarkdownUi } from "@usepico/markdown-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { diagramType, MermaidUi } from "./api.ts";
import { DiagramView } from "./ui/diagram.ts";

const codeOf = Schema.decodeUnknownOption(BlockData.code);

// A code block whose lang is mermaid becomes a diagram block, which keeps the fence's lang and text.
const claimed = (blocks: ReadonlyArray<Block>): ReadonlyArray<Block> =>
  blocks.map((block) =>
    block.type === blockTypes.code &&
    Option.getOrUndefined(codeOf(block.data))?.lang.toLowerCase() === "mermaid"
      ? { ...block, type: ActionName.make(diagramType) }
      : block,
  );

export default UiPlugin.define(MermaidUi, {
  features: BlockView(diagramType).toLayer(DiagramView),
  hooks: [MarkdownUi.hooks.blocks.on("filter", claimed)],
});
