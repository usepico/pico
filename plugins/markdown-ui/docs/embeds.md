# Embeds

## Showing an embed

`Markdown` never reads an embed's data. Its `embeds` prop gives a type and data for each image destination, compared as the markdown gives it once its escapes and entities are decoded. `![alt](destination)` then shows the `EmbedView` of that type.

An image without an embed, and an embed no plugin draws, show as a link with the alt text, a web address too.

`EmbedView` is phrasing content, so it may stand inside a paragraph, list item, table cell or link. The plugin that owns the type provides it under its own name, such as `acme/csv-ui/table`, decodes the data itself, and renders `alt` when the data does not decode.

## Making embeds for a reply

A daemon plugin makes embeds in the loop's reply hook with `replyEmbeds` of `@usepico/markdown-ui/api`. It finds the destinations, resolves the paths, skips a path that already has an embed, and gives the plugin's `embed` the file and the session.

- A plugin that also passes `web` gets each http or https destination as a URL with the session. One that leaves `web` out is never given a web address.
- The 5 seconds of the hook bound files and web addresses both.
- A `web` function decides about credentials, and about the schemes a redirect may lead to.
- The plugin needs `pico/markdown-ui` on. With it off, `replyEmbeds` leaves the reply as it is.
