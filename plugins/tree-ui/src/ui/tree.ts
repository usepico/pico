import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import type * as View from "effect/ui/View";
import * as Html from "effect/ui/html/Html";
import { BlockData, BlockView } from "@usepico/markdown-ui/api";
import { treeType } from "../api.ts";
import { type Node, treeOf } from "../tree.ts";
import styles from "./tree.module.css";

// Branches this deep and deeper start closed.
const openDepth = 2;

const Message = UiSchema.TaggedEnum({ Toggled: { path: Schema.String } });
type H = Html.H<typeof Message.Type>;

const codeOf = Schema.decodeUnknownOption(BlockData.code);

const nodes = (
  h: H,
  list: ReadonlyArray<Node>,
  depth: number,
  parent: string,
  toggled: ReadonlyArray<string>,
): View.Content<typeof Message.Type> =>
  h.ul.class(depth === 0 ? styles.tree : styles.children).children(
    list.map((node, index) => {
      const path = `${parent}/${index}`;
      if (node.children.length === 0)
        return h.li.key(path).children(h.span.class(styles.leaf).children(node.label));
      const open = depth < openDepth !== toggled.includes(path);
      return h.li
        .key(path)
        .children(
          h.button
            .class(styles.branch)
            .attr("type", "button")
            .attr("aria-expanded", `${open}`)
            .on("click", Message.Toggled({ path }))
            .children(node.label),
          open && nodes(h, node.children, depth + 1, path, toggled),
        );
    }),
  );

// The tree of a tree block, each branch opened or closed by a click on its label.
export const TreeView = Html.component({
  name: "TreeBlock",
  props: BlockView(treeType).props,
  model: Schema.Struct({ toggled: Schema.Array(Schema.String) }),
  message: Message,
}).make({
  init: () => ({ toggled: [] }),
  update: {
    Toggled: ($, { path }) =>
      $.evolve({
        toggled: (toggled) =>
          toggled.includes(path) ? toggled.filter((each) => each !== path) : [...toggled, path],
      }),
  },
  view: (h, { toggled }) => {
    const code = Option.getOrUndefined(codeOf(h.props.block.data));
    const tree = code === undefined ? undefined : treeOf(code.text);
    return tree === undefined
      ? h.p
          .class(styles.fallback)
          .children(`${h.props.block.type}: ${JSON.stringify(h.props.block.data)}`)
      : h.div.attr("aria-label", "Tree").children(nodes(h, tree, 0, "", toggled));
  },
});
