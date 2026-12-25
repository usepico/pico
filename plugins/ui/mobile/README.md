# @usepico/ui-mobile

Shows pico on an iPhone, an iOS app made with Capacitor that lays out the front end of @usepico/ui-page as a stack of pages and connects it to a running pico daemon.

Owns: the phone app with its stack of pages, the term home file, and `bun run mobile`.

Rules:

- Only this package uses Capacitor.
- One tab is one page. `Layout.open` returns to the page that already shows the tab, puts a page in the place of the one that asks for `replace`, and otherwise pushes one. The session list, `pico/workspaces-ui/tree`, is always at the bottom.
- Views under `src/page/view/` reach pico/server and the device database only through the queries in `@usepico/ui-page/api`.
- The app finds pico/server through the home file, which `bun run mobile` keeps in the app's data container while it runs, and keeps what it stores for each home under that home's keys in the device database. No file of the app's bundle or of this repo holds a port or a token.
- The web view never leaves its page. A link a page opens in a new window opens in the system's app when its scheme is http, https or mailto, and nowhere otherwise.
- `ios/` is what `cap add ios` generated, with the changes in its git history; signing settings stay out of it.

`bun run mobile -- [--home <dir>] [--simulator <udid>]` finds the pico home the way the `pico` command does, and runs the app in the simulator with that UDID or, without one, in a simulator it made for itself, named `usepico`. One simulator takes one `bun run mobile` at a time. It opens the Simulator app too, unless `--background` is given.
