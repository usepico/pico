# @usepico/ui-desktop

The pico desktop app: an Electron window that connects to a running pico daemon through pico/server and keeps its own data in a device database.

Owns: the window's front-end service, its device database (SQLite in OPFS) and the `app://pico` pages.

Rules:

- Views under `src/page/view/` reach pico/server and the device database only through the queries and commands in `src/page/api.ts`. The front-end service under `src/page/service/` is the only code that opens the connection or the database.
- Only this package uses electron, @effect/sql-sqlite-wasm and @effect/wa-sqlite.

Run it with `bun run desktop -- --home <pico home>`; the home may also come from `PICO_HOME`.
