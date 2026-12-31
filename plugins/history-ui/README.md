# @usepico/history-ui

Adds the History page, an entry for it at the bottom of the Sessions sidebar, and the group Messages to the desktop window: the page lists and searches every root session, archived ones included, and the group lists the messages whose text holds the words typed in the search box.

Owns: the tab `pico/history-ui/history`, which Mod+T, the + menu and the Pages group of the search box offer; the search box group `pico/history-ui/messages`, which answers only a query, is listed after every other group, and opens `conversationAt` of the message found.

Rules for other plugins:

- Its entry in the Sessions sidebar comes from its handler of `pico/workspaces-ui/pages`, so it shows only while `pico/workspaces-ui` is on. History itself does not need that plugin.
- It needs `pico/history`, `pico/conversation-ui` and `pico/palette-ui`. With any of them off it is off, page and group. `pico/loop`, `pico/titles`, `pico/sessions` and `pico/workspaces` are optional: while one is off its part of the page is empty, so without `pico/loop` no session is archived and none has a message time.
- The page lists the sessions `pico/transcript` has, except those `pico/sessions/children` lists, newest message first. A session with no message sorts by its creation time. It opens a row with `Layout.open` on the conversation: `reuse`, or `beside` with Mod, at the message when the search found the session by one.
- The page's search calls `pico/history/search` with `onePerSession` once for each 50 of its root sessions, so no call has a second page, and shows the result only once all of it is in. One search runs at a time, with the newest sessions: it starts a second after a session joins, leaves or gets a message, and none is cut short by a later change, so a steady run of changes gets a search about every second. A failed search is repeated every second, keeping the snippets of the last search that worked.
- Unarchive calls `pico/loop/archive` with `archived: false` and starts no run.
- The group calls `pico/history/search` once, 120 ms after the last letter, for the first 10 messages in that action's order, and leaves out the child sessions `pico/sessions/children` streams; without that list within half a second it searches every session. Its row shows the snippet with the words marked, and the session's title from `pico/titles/list`, "New session" while it has none, followed by " · Archived" when `pico/loop/states` says it is archived. Both lists wait together up to half a second; a row whose list is late stays without title or mark until the next letter.
- While pico is not connected, or `pico/history` fails, the group shows the line for it and asks again every second; the page says pico is away and keeps what it showed. A list of the page that fails shows what it held, or nothing when its plugin is off, and is asked again every second until it answers; the list of sessions itself is asked again every second too.
