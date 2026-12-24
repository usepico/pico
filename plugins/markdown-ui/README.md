# @usepico/markdown-ui

Draws markdown text in the desktop window, such as the model's replies, as headings, lists, tables and highlighted code blocks, with web and mail links that open in the system's browser or mail app, other links that show their target and open nothing, and the images the caller gives a reference for in place.

Owns: the Features `pico/markdown-ui/markdown` and `pico/markdown-ui/<type>/block-view` for its own block types, the blocks hook `pico/markdown-ui/blocks`, the term block, and the block types under `pico/markdown-ui/`.

Rules for other plugins:

- A UI plugin that draws a kind of fence turns those code blocks into blocks of its own type in a blocks hook handler and provides that type's BlockView.
- To change how a block looks, replace that type's BlockView; to add, drop or retype blocks, add a blocks hook handler.
- `Markdown` never loads an image itself. Its `images` prop names the image of `pico/images` for each destination, compared as the markdown gives it once its escapes and entities are decoded; any other image shows as a link.
- Code that shows markdown gives `Markdown.render` a `fallback` that shows the text as it is, for when `pico/markdown-ui` is off.
- A daemon plugin whose UI plugin hooks into the blocks requires `MarkdownUiApi`.
