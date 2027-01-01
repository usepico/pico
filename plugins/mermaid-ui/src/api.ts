import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Plugin } from "@usepico/kernel-api";
import { type Block, BlockData, BlockView, blockTypes } from "@usepico/markdown-ui/api";
import { UiPlugin } from "@usepico/ui/client";

export const MermaidUiApi = Plugin.api("pico/mermaid-ui", {});

export const diagramType = "pico/mermaid-ui/diagram";

export const MermaidUi = UiPlugin.api("pico/mermaid-ui", { features: [BlockView(diagramType)] });

const codeOf = Schema.decodeUnknownOption(BlockData.code);
const listOf = Schema.decodeUnknownOption(BlockData.list);
const quoteOf = Schema.decodeUnknownOption(BlockData.blockquote);

// The fence of a code block whose lang is mermaid, in any case. The window draws exactly these.
export const diagramFence = (block: Block): typeof BlockData.code.Type | undefined => {
  if (block.type !== blockTypes.code) return undefined;
  const code = Option.getOrUndefined(codeOf(block.data));
  return code?.lang.toLowerCase() === "mermaid" ? code : undefined;
};

// Every diagram fence of the blocks in document order, also in a list item or a blockquote, since
// the window runs the blocks hook on each of those levels.
export const diagramFences = (blocks: ReadonlyArray<Block>): ReadonlyArray<string> =>
  blocks.flatMap((block) => {
    const fence = diagramFence(block);
    if (fence !== undefined) return [fence.text];
    const list = Option.getOrUndefined(listOf(block.data));
    if (block.type === blockTypes.list && list !== undefined)
      return list.items.flatMap((item) => diagramFences(item.children));
    const quote = Option.getOrUndefined(quoteOf(block.data));
    return block.type === blockTypes.blockquote && quote !== undefined
      ? diagramFences(quote.children)
      : [];
  });

// The blocks with the text of each diagram fence replaced by what `text` answers for its index in
// diagramFences.
export const mapDiagramFences = (
  blocks: ReadonlyArray<Block>,
  text: (text: string, index: number) => string,
): ReadonlyArray<Block> => {
  let index = 0;
  const level = (each: ReadonlyArray<Block>): ReadonlyArray<Block> =>
    each.map((block) => {
      const fence = diagramFence(block);
      if (fence !== undefined)
        return { ...block, data: { ...fence, text: text(fence.text, index++) } };
      const list = Option.getOrUndefined(listOf(block.data));
      if (block.type === blockTypes.list && list !== undefined)
        return {
          ...block,
          data: {
            ...list,
            items: list.items.map((item) => ({ ...item, children: level(item.children) })),
          },
        };
      const quote = Option.getOrUndefined(quoteOf(block.data));
      return block.type === blockTypes.blockquote && quote !== undefined
        ? { ...block, data: { ...quote, children: level(quote.children) } }
        : block;
    });
  return level(blocks);
};
