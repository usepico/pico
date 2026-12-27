# @usepico/ui-page

The front end that pico's apps share: it connects to pico, loads the front-end code of its plugins, keeps data on the device and shows a plugin's Features, inside the shell an app builds around it.

Owns: the term shell, the part of an app that lays out tabs and says where pico is; the term source, what a shell gives the front end to find pico with, and `PluginSource`, what it gives it to list and import the plugins with; the query `ConnectionStatus`; the device database (SQLite in OPFS), the copy in it of each session the window has shown and the drafts in it with their images; a tab's content, title and identity; the menu that opens the Features and the openers plugins offer; the icons that shells and the menu draw, which the shell styles as `.pico-icon`; and the colors and plugin stylesheets on the page.

Rules for shells:

- A shell says where to connect and under which key prefix its data lives. What a shell's page runs of this package knows no server.json, home directory or app URL. `@usepico/ui-page/home` finds the pico home for a process that starts a shell, the way the `pico` command does.
- A shell publishes the tabs it has to `shownTabs`, first once the saved ones are back and then after each change, with a tab that moves in every one. `pico/workspaces-ui` discards a blank draft that is in none of them.
- The front end asks the source again each second while it is not connected or is still connecting, so a source answers at once with where pico is now, or with a reason a person can read.
- A shell that reaches pico through a relay pairs with `pairThrough` and gives its source the target `relayed` makes. It keeps the credential itself, out of the device database. Once pico refuses the credential, its source answers with a reason and no target, so nothing dials the relay again.
- A shell gives each pico it can connect to a key prefix that no other prefix starts with, and everything kept for that pico, such as its sessions and plugin answers, is under it. A prefix stays with its pico: the copies of sessions the connected pico does not have are deleted.
- A shell whose window can wait before it closes waits for `DraftStore.written`, up to a limit: the page ends with its database worker, which may not have run its last writes yet. A page that reloads need not: what it hands the worker as it goes is still written.
- `@usepico/page-build` builds the page of a shell with every plugin in it, on one copy of effect. A shell that imports bundles instead, as the phone app does, serves the files `@usepico/ui-page/build` and `@usepico/ui-page/shared-effect` make beside its page, builds its page with `effectOfTheWindow`, and puts the import map in its HTML. One page per origin can have the device database open.
- Only this package uses @effect/sql-sqlite-wasm and @effect/wa-sqlite, and it never imports an app.
- Views, here and in a shell, reach pico/server and the device database only through queries and commands, those of `@usepico/ui-page/api` among them. The front-end service under `src/service/`, with the worker in `src/worker.ts` that it starts, is the only code here that opens the connection or the database.
- Only pico's own answers are written to the copy of a session, and only `pico/conversation-ui/gone` deletes one, with the draft of its session. It is asked about each draft without a start too. A plugin's layer and components get the services of `@usepico/ui/client` and nothing else of the page, so no plugin reaches the device database.
- While pico answers, only the plugins it lists run. The last ones the device knows run in a page that starts without it. `bundlesThrough` imports a bundle only after its text matches the sha256 pico/ui/list gave.
