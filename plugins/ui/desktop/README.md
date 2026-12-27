# @usepico/ui-desktop

Shows pico in a desktop window, an Electron app that lays out the front end of @usepico/ui-page in Spaces, each with a sidebar and Panels of tabs, and connects it to a running pico daemon.

Owns: the window with its Spaces, sidebars, Panels and tabs, its fonts, Onest and Geist Mono, which `src/shell.ts` serves with their licence texts, `src/shell.ts`, which each start of pico builds the window's page from, the page that waits while a home has none, and `bun run desktop`.

Rules:

- Only this package uses electron and dockview.
- Views under `src/page/view/` reach pico/server and the device database only through the queries and commands in `@usepico/ui-page/api`.
- The app holds no page. The main process serves the one that `page/current.json` of the home names, and the files of each page under its id. The window asks `pico/daemon/plugins` at each connection, before it runs a plugin, and when pico has another page it writes its drafts and its layout and opens that one in its own place. Without pico it runs the plugins `page/current.json` says were on.
- The window finds pico/server through the server.json of its home, which the main process serves to it, and keeps what it stores for each home under that home's keys in the device database.
- What the page asks of the main process, other than its files, goes through `src/main/preload.ts`, which no frame in the page gets. A route of the app's scheme answers every frame, and cannot tell which one asked.
- The window never leaves its page or opens a window of its own. A URL a page opens in a new window, such as an `<a target="_blank">` link, opens in the system's browser or mail app when its scheme is http, https or mailto, and nowhere otherwise.
- The window loads an image only from a `blob:` URL, never from the web.
- A Space has at most one sidebar, at its left, which shows a Feature a plugin lists in `sidebars`. It is no Panel: it holds no tabs, and `Layout.open` never opens or replaces anything in it. While no loaded plugin offers a sidebar, none shows, and each Space keeps its own for when one does.
- The window is islands: the strip and the sidebar lie on the `sidebar` token, and each Panel is a card of `background` with corners of `radius` plus 4 px and 8 px around it. Every color in its CSS is a token or a mix of tokens, so a theme plugin restyles all of it.
- On macOS the strip is the title bar: the main process hides the system's, and the page leaves the room that `env(titlebar-area-x)` reports free for the system's buttons and drags the window by the strip's empty part. The other platforms keep the system's title bar, and `data-title-bar` on the page's root says which. The icons the window draws are inline Lucide SVG, only the ones in use.
- The window says nothing about the connection while it is up. While it is not, one line at the end of the strip, which is `#root`, says so, after a second, so that a quick restart does not show it.
- The layout lives only in the device database, as one row for each home; pico/server never sees it.

`bun run desktop` finds the pico home the way the `pico` command does: `--home <dir>`, then `PICO_HOME`, then `~/.pico-next`.
