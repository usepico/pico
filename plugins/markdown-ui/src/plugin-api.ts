import * as Schema from "effect/Schema";
import { Action, ActionName, Plugin } from "@usepico/kernel-api";

// A block's type is named like an action, <scope>/<plugin>/<name>, and belongs to that plugin.
export const Block = Schema.Struct({ key: Schema.String, type: ActionName, data: Schema.Json });
export type Block = typeof Block.Type;

export const MarkdownUiApi = Plugin.api("pico/markdown-ui", {
  actions: {
    parse: Action.define({
      description:
        "Parse one markdown text into the blocks pico/markdown-ui shows at its top level, before any pico/markdown-ui/blocks handler runs, with no embeds. A block of a list item or a blockquote holds its own level in its data. The same text always gives the same blocks. Never fails for a text.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Array(Block),
    }),
    destinations: Action.define({
      description:
        "List the destinations of the images that markdown texts show, each distinct one once, in the order the texts show them. A destination is as the markdown gives it, without angle brackets and with its escapes and entities decoded, neither percent-decoded nor resolved: the path that Markdown's embeds are matched with. An image inside another image's alt text, in code or in an HTML block shows no image and is left out. A web address is listed like any other destination.",
      input: Schema.Struct({ texts: Schema.Array(Schema.String) }),
      output: Schema.Array(Schema.String),
    }),
  },
});
