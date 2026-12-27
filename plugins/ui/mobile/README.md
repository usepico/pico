# @usepico/ui-mobile

Shows pico on an iPhone, an iOS app made with Capacitor that pairs with a pico, fetches the page that pico built for the phone, keeps it, and shows it: that page lays out the front end of @usepico/ui-page as a stack of pages and connects it to the pico, through a relay.

Owns: the phone app with its stack of pages, its own page that pairs and fetches, `src/shell.ts`, the shell of the page pico builds for the phone, the pages the app keeps (`ios/App/App/PageStore.swift`), the saved pairing in the iOS keychain, the `usepico://` links of the phone, the term home file, and `bun run mobile`.

Rules:

- Only this package uses Capacitor.
- One tab is one page. `Layout.open` returns to the page that already shows the tab, puts a page in the place of the one that asks for `replace`, and otherwise pushes one. The session list, `pico/workspaces-ui/tree`, is always at the bottom.
- The app comes with one page that pairs, fetches pico's page for the phone and keeps it. Everything else is in the page pico built, with pico's own plugins and the user's, on the same effect as the Mac's. A page that needs a native call the installed app lacks fails where it uses it. No version rule ties app and page. It keeps the page it shows and the one before, from the pico it is paired with and no other, excluded from the iOS backup: after a pairing with another pico, no page of the old one stays or shows. A file is used only after its size and sha256 match `page.json`, and a page is shown only when all its files are whole.
- A new page goes on trial. It must say that it started within 10 seconds in which the app is in front, and must not end the app or its web view while it starts, else it is refused by its id until pico has another page, and the page before it comes back. The page says it started once its front end is mounted and the part that takes later pages runs. A page that is ready replaces the shown one at once while the user has not touched the page since the app was opened or came to the front, otherwise when the app next leaves the front, after the page wrote its drafts and stack. Never under a finger or an open keyboard.
- Only the app's own page pairs. A shown page that wants to pair and a `usepico://` link make the app open its own page, whose Close goes back.
- Views under `src/page/view/` reach pico/server and the device database only through the queries and commands in `@usepico/ui-page/api` and `src/page/api.ts`.
- The app shows the pico of its home file, else the one it is paired with, else the pairing page. `bun run mobile` keeps the home file in the app's data container while it runs and removes it when it stops, except after a SIGKILL.
- The token a pairing gives is in the keychain and nowhere else: not in the device database, a log or a message. After pico has unpaired the phone, only the server id stays there. A new pairing starts the page again, so nothing of the old pico is left in it. A `usepico://pair` link only fills in the pairing form, because any web page can open one. Only a press on Pair pairs. What the app stores for a home or a paired pico is under that pico's keys in the device database. No file of the app's bundle or of this repo holds a port or a token.
- The web view never leaves its page. A link a page opens in a new window opens in the system's app when its scheme is http, https or mailto, and nowhere otherwise.
- `ios/` is what `cap add ios` generated, with the changes in its git history; signing settings stay out of it.

`bun run mobile -- [--home <dir>] [--simulator <udid>]` finds the pico home the way the `pico` command does, and runs the app in the simulator with that UDID or, without one, in a simulator it made for itself, named `usepico`. One simulator takes one `bun run mobile` at a time. It opens the Simulator app too, unless `--background` is given.
