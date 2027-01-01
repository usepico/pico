# What the device keeps

The front end keeps data in a SQLite database on the device, in OPFS, in a worker. One page per origin can have it open.

| What                                        | Who reads it                                                                               |
| ------------------------------------------- | ------------------------------------------------------------------------------------------ |
| A copy of each session the window has shown | `Entries` in `@usepico/ui/client`                                                          |
| The drafts, with their images               | `Drafts`                                                                                   |
| The copies plugins keep                     | `Copies`, only the copies of the plugin's own name in the connected pico                   |
| A plugin's persisted query answers          | The plugin's queries, so a window that starts while pico is down shows what it showed last |

## Rules

- Only pico's own answers are written to the copy of a session.
- Only `pico/conversation-ui/gone` deletes a copy, with the draft of its session. It is asked about each draft without a start too.
- The device keeps the id of a session it deletes only once `pico/transcript` says it was deleted. So a window that starts while pico is stopped shows it as deleted.
- When the copies of all plugins and picos together pass 100 MiB, the key used longest ago goes first, with all its parts.
- A plugin's layer and components get the services of `@usepico/ui/client` and nothing else of the page, so no plugin reaches the device database.

## For people who change this package

- Only this package uses `@effect/sql-sqlite-wasm` and `@effect/wa-sqlite`, and it never imports an app.
- Views, here and in a shell, reach pico/server and the device database only through queries and commands, those of `@usepico/ui-page/api` among them.
- The front-end service under `src/service/`, with the worker in `src/worker.ts` that it starts, is the only code here that opens the connection or the database.
