# @usepico/html

Tells the model it can show an HTML page in its reply with `![title](/abs/page.html)`, keeps a copy of the page when the reply is written, and draws the copy in the conversation with `pico/html-ui`, with an Open button that shows it in a page beside the conversation.

Owns: the embed type `pico/html/page`, whose data is `{ session, hash, name }`, and the copies under the plugin's data folder, `<session>/<sha256>/<name>`, which a delete of the session removes.

Rules for other plugins:

- Only a daemon holds a copy's path. A front end reads a page by its embed's data through `pico/html/read` and never stores the path it gets.
- The plugin adds a system part to every model request, at priority 350. It is the same text each time, so it does not break the provider's prompt cache.
- The plugin requires `pico/html-ui`, `pico/files-ui`, `pico/markdown-ui`, `pico/ui` and `pico/transcript`, and is off while any of them is.
