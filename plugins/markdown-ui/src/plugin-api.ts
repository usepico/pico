import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";

export const MarkdownUiApi = Plugin.api("pico/markdown-ui", {
  actions: {
    destinations: Action.define({
      description:
        "List the destinations of the images that markdown texts show, each distinct one once, in the order the texts show them. A destination is as the markdown gives it, without angle brackets and with its escapes and entities decoded, neither percent-decoded nor resolved: the path that Markdown's embeds are matched with. An image inside another image's alt text, in code or in an HTML block shows no image and is left out, and so is an image whose destination is a web address (http, https or mailto), which Markdown always shows as a link.",
      input: Schema.Struct({ texts: Schema.Array(Schema.String) }),
      output: Schema.Array(Schema.String),
    }),
  },
});
