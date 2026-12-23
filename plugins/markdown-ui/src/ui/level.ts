import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { UiPlugin } from "@usepico/ui/client";
import { Block, BlockData, BlockView, blockTypes, MarkdownUi } from "../api.ts";
import { codeElement } from "./code.ts";
import styles from "./markdown.module.css";

const viewName = (type: string) => `${type}/block-view`;

const codeData = Schema.decodeUnknownOption(BlockData.code);

// A block of a type no plugin draws: a code block while its data still holds a lang and a text,
// such as a fence a plugin claimed and then left undrawn, else one line of text.
const undrawn = <M>(h: Html.H<M>, block: Block, key: string) => {
  const code = Option.getOrUndefined(codeData(block.data));
  if (code === undefined)
    return h.p
      .key(key)
      .class(styles.fallback)
      .children(`${block.type}: ${JSON.stringify(block.data)}`);
  return BlockView(blockTypes.code).render(h, {
    key,
    props: { block: { ...block, type: blockTypes.code as Block["type"] } },
    fallback: () => codeElement(h, code).key(key),
  });
};

const Message = UiSchema.TaggedEnum({
  Provided: { features: Schema.Array(Schema.String) },
  Ran: { blocks: Schema.Array(Block) },
});

// A tab keeps the context it mounted with while the window's plugins change, so the Features the
// level may render are the ones in that context, which the subscription runs in.
const providedHere = Stream.fromEffect(
  Effect.map(UiPlugin.provided, (features) => Message.Provided({ features: [...features] })),
);

const ran = (blocks: ReadonlyArray<Block>) =>
  Stream.unwrap(
    Effect.map(MarkdownUi.hooks.blocks.runner, (run) => run(Stream.succeed(blocks))),
  ).pipe(Stream.map((shown) => Message.Ran({ blocks: [...shown] })));

// One level of blocks, run through the blocks hook, each drawn by the BlockView of its type.
// Feature.render fails the level when no plugin provides the view, so a block whose view nobody
// provides shows as undrawn instead.
export const LevelView = Html.component({
  name: "BlockLevel",
  props: Schema.Struct({ blocks: Schema.Array(Block) }),
  model: Schema.Struct({
    provided: Schema.NullOr(Schema.Array(Schema.String)),
    shown: Schema.NullOr(Schema.Array(Block)),
  }),
  message: Message,
}).make({
  init: () => ({ provided: null, shown: null }),
  update: {
    Provided: ($, { features }) => $.evolve({ provided: () => features }),
    Ran: ($, { blocks }) => $.evolve({ shown: () => blocks }),
  },
  subscriptions: ({ props }) => [
    Subscription.make("provided", providedHere),
    Subscription.make("blocks", JSON.stringify(props.blocks), () => ran(props.blocks)),
  ],
  view: (h, { provided, shown }) =>
    h.div.class(styles.level).children(
      provided === null || shown === null
        ? []
        : shown.map((block) => {
            const key = `${block.type} ${block.key}`;
            return provided.includes(viewName(block.type))
              ? BlockView(block.type).render(h, {
                  key,
                  props: { block },
                  fallback: () => undrawn(h, block, key),
                })
              : undrawn(h, block, key);
          }),
    ),
});
