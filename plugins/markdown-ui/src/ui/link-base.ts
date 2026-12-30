import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";

// Tells every block below it, at any depth, the folder the text's relative paths are read from.
export const LinkBase = Html.component({
  name: "MarkdownLinkBase",
  props: Schema.Struct({ base: Schema.NullOr(Schema.String) }),
  model: Schema.Struct({}),
  message: Schema.Never,
  shares: {
    value: ({ props }) => ({ base: props.base }),
    schema: Schema.Struct({ base: Schema.NullOr(Schema.String) }),
  },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  parts: () => ({}),
});

export const readsBase = { base: { provider: LinkBase, optional: true } } as const;
