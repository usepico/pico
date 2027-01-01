# Show markdown

Code that shows markdown renders `Markdown` with the text. Give `Markdown.render` a `fallback` that shows the text as it is, for when `pico/markdown-ui` is off.

A daemon plugin whose UI plugin hooks into the blocks requires `MarkdownUiApi`.

## Links

`Markdown`'s optional `base` is the absolute folder that relative paths in links are read from, at any depth.

A link that is not a web or mail link runs the `pico/ui/links` hook with its href and the base, and is clickable only when a handler claims it. A link that `readMention` of `pico/mentions` reads as a mention opens with `reveal`, any other with `reuse`. This plugin knows no plugin that claims.

## Blocks

To change how a block looks, replace that type's `BlockView`. To add, drop or retype blocks, add a handler to the `blocks` hook. A UI plugin that draws a kind of fence turns those code blocks into blocks of its own type in a handler, and provides that type's `BlockView`.
