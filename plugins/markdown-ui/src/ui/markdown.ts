import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { Markdown } from "../api.ts";
import { parsed } from "../parse.ts";
import { LevelView } from "./level.ts";
import { LinkBase } from "./link-base.ts";
import styles from "./markdown.module.css";

export const MarkdownView = Html.component({
  name: "Markdown",
  props: Markdown.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const { text, embeds, base, localEmbed } = h.props;
    const local = localEmbed === undefined ? undefined : { type: localEmbed, base: base ?? null };
    return h.div
      .class(styles.markdown)
      .attr("data-testid", "markdown-ui/markdown")
      .children(
        LinkBase(h, {
          key: "base",
          props: { base: base ?? null },
          view: () =>
            LevelView(h, {
              key: "blocks",
              props: { blocks: parsed(text, embeds, local) },
            }),
        }),
      );
  },
});
