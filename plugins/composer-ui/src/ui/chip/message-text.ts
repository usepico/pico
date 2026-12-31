import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { MessageText } from "../../api.ts";
import { CopiedChips, withChips } from "./chip.ts";

export const MessageTextView = Html.component({
  name: "MessageText",
  props: MessageText.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.span.onMount(CopiedChips()).children(...withChips(h, h.props.text, "text")),
});
