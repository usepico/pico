# @usepico/markdown-ui

Draws markdown text in the desktop window, such as the model's replies, as headings, lists, tables and highlighted code blocks, with web and mail links that open in the system's browser or mail app and other links that show their target and open nothing.

Owns: the Features `pico/markdown-ui/markdown` and `pico/markdown-ui/<type>/block-view` for its own block types, the blocks hook `pico/markdown-ui/blocks`, the term block, and the block types under `pico/markdown-ui/`.

Rules for other plugins:

- A UI plugin that draws a kind of fence turns those code blocks into blocks of its own type in a blocks hook handler and provides that type's BlockView; a block of a type nobody draws shows as a code block or one line of text.
- To change how a block looks, replace that type's BlockView; to add, drop or retype blocks, add a blocks hook handler.
- A block type is `<plugin>/<name>`, named for the plugin that adds it.
- Code that shows markdown renders `Markdown` only while the window provides it, as `pico/markdown-ui` may be off, and shows the text as it is otherwise.
- A daemon plugin whose UI plugin hooks into the blocks requires `MarkdownUiApi`.
