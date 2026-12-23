# @usepico/ui-desktop

Shows pico in a desktop window, an Electron app that lays out the front end of @usepico/ui-page in Spaces, Panels and tabs and connects it to a running pico daemon.

Owns: the window with its Spaces, Panels and tabs, and `bun run desktop`.

Rules:

- Only this package uses electron and dockview.
- Views under `src/page/view/` reach pico/server and the device database only through the queries and commands in `src/page/api.ts` and `@usepico/ui-page/api`.
- The window finds pico/server through the server.json of its home, which the main process serves to it, and keeps what it stores for each home under that home's keys in the device database.
- The window never leaves its page or opens a window of its own. A URL a page opens in a new window, such as an `<a target="_blank">` link, opens in the system's browser or mail app when its scheme is http, https or mailto, and nowhere otherwise.
- The window loads an image only from a `blob:` URL, never from the web.
- The layout lives only in the device database, as one row for each home; pico/server never sees it.

`bun run desktop` finds the pico home the way the `pico` command does: `--home <dir>`, then `PICO_HOME`, then `~/.pico-next`.
