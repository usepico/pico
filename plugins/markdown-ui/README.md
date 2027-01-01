# @usepico/markdown-ui

Shows markdown, such as the model's replies, as headings, lists, tables and highlighted code.

![A reply with a heading, a numbered list, a table and a code block](docs/reply.png)

## How it behaves

- Web and mail links open in the system's browser or mail app.
- Any other link opens in the plugin that handles it through the `pico/ui/links` hook, such as a session or a skill. With no handler it shows its target and opens nothing.
- `![alt](destination)` shows the embed a caller gave for that destination, such as an image. An image with no embed, and an embed no plugin draws, show as a link with the alt text, a web address too.
- `![alt](destination)` of a file on this machine shows that picture in place when the caller asks for it, as [`markdown-preview`](../markdown-preview/README.md) does. Web addresses stay links.
- A plugin can draw a kind of code fence itself. [`mermaid-ui`](../mermaid-ui/README.md) and [`tree-ui`](../tree-ui/README.md) do.

## Watch out

- Relative paths in a link are read from `base`, an absolute folder that the caller gives. A reply in the conversation gets the session's working directory.
- Code that shows markdown, or adds embeds to a reply: [Show markdown](docs/show-markdown.md) and [Embeds](docs/embeds.md).
- To draw a kind of fence, use the `blocks` hook, whose description is in [src/api.ts](src/api.ts). To change how a block looks, replace its `BlockView`: [Show markdown](docs/show-markdown.md).
