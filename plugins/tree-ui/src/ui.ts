import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ActionName } from "@usepico/kernel-api";
import { type Block, BlockData, BlockView, blockTypes, MarkdownUi } from "@usepico/markdown-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { TreeUi, treeType } from "./api.ts";
import { treeOf } from "./tree.ts";
import { TreeView } from "./ui/tree.ts";

const codeOf = Schema.decodeUnknownOption(BlockData.code);

// A code block whose lang is tree and whose text draws a tree becomes a tree block, which keeps the
// fence's lang and text.
const claimed = (blocks: ReadonlyArray<Block>): ReadonlyArray<Block> =>
  blocks.map((block) => {
    const code =
      block.type === blockTypes.code ? Option.getOrUndefined(codeOf(block.data)) : undefined;
    return code?.lang === "tree" && treeOf(code.text) !== undefined
      ? { ...block, type: ActionName.make(treeType) }
      : block;
  });

export default UiPlugin.define(TreeUi, {
  features: BlockView(treeType).toLayer(TreeView),
  hooks: [MarkdownUi.hooks.blocks.on("filter", claimed)],
});
