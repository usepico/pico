import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Block, BlockData, BlockView, blockTypes, MarkdownUi } from "../api.ts";
import { codeElement } from "./code.ts";
import styles from "./markdown.module.css";

const codeData = Schema.decodeUnknownOption(BlockData.code);

// A block of a type no plugin draws: a code block while its data still holds a lang and a text,
// such as a fence a plugin claimed and then left undrawn, else one line of text.
const undrawn = <M>(h: Html.H<M>, block: Block, key: string) => {
  const code = Option.getOrUndefined(codeData(block.data));
  if (code === undefined)
    return h.p.class(styles.fallback).children(`${block.type}: ${JSON.stringify(block.data)}`);
  return BlockView(blockTypes.code).render(h, {
    key,
    props: { block: { ...block, type: blockTypes.code as Block["type"] } },
    fallback: () => codeElement(h, code),
  });
};

const Message = UiSchema.TaggedEnum({
  Ran: { blocks: Schema.Array(Block) },
});

const ran = (blocks: ReadonlyArray<Block>) =>
  Stream.unwrap(
    Effect.map(MarkdownUi.hooks.blocks.runner, (run) => run(Stream.succeed(blocks))),
  ).pipe(Stream.map((shown) => Message.Ran({ blocks: [...shown] })));

export const LevelView = Html.component({
  name: "BlockLevel",
  props: Schema.Struct({ blocks: Schema.Array(Block) }),
  model: Schema.Struct({ shown: Schema.NullOr(Schema.Array(Block)) }),
  message: Message,
}).make({
  init: () => ({ shown: null }),
  update: {
    Ran: ($, { blocks }) => $.evolve({ shown: () => blocks }),
  },
  subscriptions: ({ props }) => [
    Subscription.make("blocks", JSON.stringify(props.blocks), () => ran(props.blocks)),
  ],
  view: (h, { shown }) =>
    h.div.class(styles.level).children(
      shown?.map((block) => {
        const key = `${block.type} ${block.key}`;
        return BlockView(block.type).render(h, {
          key,
          props: { block },
          fallback: () => undrawn(h, block, key),
        });
      }),
    ),
});
