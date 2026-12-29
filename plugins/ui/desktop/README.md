# @usepico/ui-desktop

Shows pico in a desktop window, an Electron app that lays out the front end of @usepico/ui-page in Spaces, each with a sidebar and Panels of tabs, and connects it to a running pico daemon.

Owns: the window with its Spaces, sidebars, Panels and tabs, their right-click menus, Space names and reopening of what the user closed, its fonts, Onest and Geist Mono, with their licence texts, `src/shell.ts`, which each start of pico builds the window's page from, the page that waits while a home has none, and `bun run desktop`.

Rules:

- Only this package uses electron and dockview.
- Views under `src/page/view/` reach pico/server and the device database only through the queries and commands in `@usepico/ui-page/api`.
- The app holds no page. The main process serves the one that `page/current.json` of the home names, and the files of each page under its id. The window asks `pico/daemon/plugins` at each connection, before it runs a plugin, and when pico has another page it writes its drafts and its layout and opens that one in its own place. Without pico it runs the plugins `page/current.json` says were on.
- The window finds pico/server through the server.json of its home, which the main process serves to it, and keeps what it stores for each home under that home's keys in the device database.
- What the page asks of the main process, other than its files, goes through `src/main/preload.ts`, which no frame in the page gets. A route of the app's scheme answers every frame, and cannot tell which one asked.
- The window never leaves its page or opens a window of its own. A URL a page opens in a new window, such as an `<a target="_blank">` link, opens in the system's browser or mail app when its scheme is http, https or mailto, and nowhere otherwise. It loads an image only from a `blob:` URL, never from the web.
- A Space has at most one sidebar, at its left, which shows a Feature a plugin lists in `sidebars`. It is no Panel: it holds no tabs, and `Layout.open` never opens or replaces anything in it. While no loaded plugin offers a sidebar, none shows, and each Space keeps its own for when one does.
- The window is islands: the strip and sidebar lie on the `sidebar` token, each Panel is a `background` card with 8 px around it, and every color in its CSS but its shadows is a token or a mix of tokens, so a theme plugin restyles all of it.
- On macOS the strip is the title bar: the page leaves free the room for the system's window buttons and drags the window by the strip and by the top of the page that waits; other platforms keep the system's title bar. While connected the window says nothing about the connection, and otherwise one line at the end of the strip, which is `#root`, says so after a second. The end of the strip shows the Features that loaded plugins list in `bar`, after the connection line. The window itself listens to no key: it offers the commands `pico/ui/toggle-sidebar`, `close-tab`, `close-window`, `open-tab`, `go-to-tab-1` to `go-to-tab-9` and `reopen-closed`, which `pico/keys-ui` binds to keys. Its application menu is Electron's default with the close item on `CmdOrCtrl+Shift+W` and nothing on `CmdOrCtrl+W`, so past a dialog or with `pico/keys-ui` off Command+W closes nothing, and Shift+Command+W still closes the window.
- The layout lives only in the device database, as one row for each home; pico/server never sees it. The window's size, position and maximized or full screen state live in the app's user data, one value for all homes, since a position only means something on this machine's displays. Closed tabs and Spaces live in memory until the window closes, newest first, and a closed tab that showed a blank draft begins the draft again when it reopens.

`bun run desktop` finds the pico home the way the `pico` command does: `--home <dir>`, then `PICO_HOME`, then `~/.pico-next`.
