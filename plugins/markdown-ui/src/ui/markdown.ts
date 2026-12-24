import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { Markdown } from "../api.ts";
import { parsed } from "../parse.ts";
import { LevelView } from "./level.ts";
import styles from "./markdown.module.css";

export const MarkdownView = Html.component({
  name: "Markdown",
  props: Markdown.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.div
      .class(styles.markdown)
      .children(
        LevelView(h, { key: "blocks", props: { blocks: parsed(h.props.text, h.props.images) } }),
      ),
});
