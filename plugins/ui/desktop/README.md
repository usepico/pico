# @usepico/ui-desktop

The pico desktop app: an Electron window that connects to a running pico daemon through pico/server and keeps its own data in a device database.

Owns: the window's front-end service, its device database (SQLite in OPFS), the `app://pico` pages, the layout of Spaces, Panels and tabs, and the roots that show plugins' Features in tabs.

Rules:

- Views under `src/page/view/` reach pico/server and the device database only through the queries and commands in `src/page/api.ts`. The front-end service under `src/page/service/` is the only code that opens the connection or the database.
- Only this package uses electron, @effect/sql-sqlite-wasm and @effect/wa-sqlite.
- The window never leaves its page or opens a window of its own. A URL a page opens in a new window, such as an `<a target="_blank">` link, opens in the system's browser or mail app when its scheme is http, https or mailto, and nowhere otherwise.
- The layout lives only in the device database, as one row; pico/server never sees it.
- The window imports a plugin's bundle only after its text matches the sha256 pico/ui/list gave. It keeps each home's last list, bundles and plugin answers in the device database under that home's keys, and runs the stored list only when it starts without pico/server.

Run it with `bun run desktop`. It finds the pico home the way the `pico` command does: `--home <dir>`, then `PICO_HOME`, then `~/.pico-next`.
