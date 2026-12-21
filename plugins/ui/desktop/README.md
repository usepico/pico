# @usepico/ui-desktop

The pico desktop app: an Electron window that connects to a running pico daemon through pico/server and keeps its own data in a device database.

Owns: the window's front-end service, its device database (SQLite in OPFS), the `app://pico` pages, and the roots that show plugins' Features.

Rules:

- Views under `src/page/view/` reach pico/server and the device database only through the queries and commands in `src/page/api.ts`. The front-end service under `src/page/service/` is the only code that opens the connection or the database.
- Only this package uses electron, @effect/sql-sqlite-wasm and @effect/wa-sqlite.
- The window imports a plugin's bundle only after its text matches the sha256 pico/ui/list gave, and keeps the last list and each bundle in the device database to start without pico/server.

Run it with `bun run desktop`. It finds the pico home the way the `pico` command does: `--home <dir>`, then `PICO_HOME`, then `~/.pico-next`.
