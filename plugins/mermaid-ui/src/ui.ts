import { ActionName } from "@usepico/kernel-api";
import { type Block, BlockView, MarkdownUi } from "@usepico/markdown-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { diagramFence, diagramType, MermaidUi } from "./api.ts";
import { DiagramView } from "./ui/diagram.ts";

// A code block whose lang is mermaid becomes a diagram block, which keeps the fence's lang and text.
const claimed = (blocks: ReadonlyArray<Block>): ReadonlyArray<Block> =>
  blocks.map((block) =>
    diagramFence(block) === undefined ? block : { ...block, type: ActionName.make(diagramType) },
  );

export default UiPlugin.define(MermaidUi, {
  features: BlockView(diagramType).toLayer(DiagramView),
  hooks: [MarkdownUi.hooks.blocks.on("filter", claimed)],
});
