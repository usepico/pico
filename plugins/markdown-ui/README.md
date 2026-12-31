# @usepico/markdown-ui

Draws markdown text in the desktop window, such as the model's replies, as headings, lists, tables and highlighted code blocks, with web and mail links that open in the system's browser or mail app, other links that open in the plugin that claims them through the `pico/ui/links` hook, or else show their target and open nothing, and the embeds the caller gives for an image's destination in place.

Owns: the Features `pico/markdown-ui/markdown`, `pico/markdown-ui/<type>/block-view` for its own block types and `<type>/embed-view` for the embed type of any plugin, the blocks hook `pico/markdown-ui/blocks`, the terms block and embed, the block types under `pico/markdown-ui/`, and the action `pico/markdown-ui/destinations`.

Rules for other plugins:

- A UI plugin that draws a kind of fence turns those code blocks into blocks of its own type in a blocks hook handler and provides that type's BlockView.
- To change how a block looks, replace that type's BlockView; to add, drop or retype blocks, add a blocks hook handler.
- `Markdown` never reads an embed's data. Its `embeds` prop gives a type and data for each image destination, compared as the markdown gives it once its escapes and entities are decoded, and `![alt](destination)` shows the `EmbedView` of that type. An image without an embed and an embed no plugin draws show as a link with the alt text, a web address too.
- `EmbedView` is phrasing content, so it may stand inside a paragraph, list item, table cell or link. Its props are `data`, `alt` and `inLink`, which is true when the embed stands inside a link, where it must not be a link itself. The plugin that owns the type provides it under its own name, such as `acme/csv-ui/table`, decodes the data itself, and renders `alt` when the data does not decode.
- A daemon plugin makes embeds in the loop's reply hook with `replyEmbeds` of `@usepico/markdown-ui/api`, which finds the destinations, resolves the paths, skips a path that already has an embed and gives the plugin's `embed` the file and the session. A plugin that also passes `web` gets each http or https destination as a URL with the session, and one that leaves `web` out is never given a web address. The 5 seconds of the hook bound files and web addresses both. A `web` function decides about credentials, and about the schemes a redirect may lead to. The plugin needs `pico/markdown-ui` on: with it off, `replyEmbeds` leaves the reply as it is.
- `Markdown`'s optional `localEmbed` is an embed type that every image with a local destination, one with no scheme and no `//`, and no embed of its own in `embeds`, shows as, with the data `{ href, base }` where `base` is the text's own base or null. Web addresses and other schemes stay links.
- `Markdown`'s optional `base` is the absolute folder that relative paths in links are read from, at any depth. A link that is not a web or mail link runs the `pico/ui/links` hook with its href and the base, and is clickable only when a handler claims it. A link that `readMention` of pico/mentions reads as a mention opens with `reveal`, any other with `reuse`. This plugin knows no plugin that claims.
- Code that shows markdown gives `Markdown.render` a `fallback` that shows the text as it is, for when `pico/markdown-ui` is off.
- A daemon plugin whose UI plugin hooks into the blocks requires `MarkdownUiApi`.
