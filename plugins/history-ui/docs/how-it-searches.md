# How the page and Messages search

## The History page

- It lists the sessions `pico/transcript` has, except those `pico/sessions/children` lists, newest message first. While `pico/sessions` is off there is no such list, and child sessions show.
- Its search calls `pico/history/search` with `onePerSession` once for each 50 root sessions, so no call has a second page. It shows the result only once all of it is in.
- One search runs at a time, on the newest sessions. A new one starts a second after a session joins, leaves or gets a message, and none is cut short by a later change. A steady run of changes gets a search about every second.
- A failed search is repeated every second, and the snippets of the last search that worked stay.
- While pico is not connected the page says so and keeps what it showed.

## The Messages group

- It answers only a query. It calls `pico/history/search` once, 120 ms after the last letter, for the first 10 messages in that action's order.
- It leaves out the child sessions that `pico/sessions/children` streams. When that list fails or takes over half a second, it searches every session, child sessions included.
- A row shows the snippet with the words marked and the session's title from `pico/titles/list`: "New session" while it has none. " · Archived" follows the title when `pico/loop/states` says the session is archived.
- The titles and the archived list wait together up to half a second. A row whose list is late stays without title or mark until the next letter.
- While pico is not connected, or `pico/history` fails, the group shows a line for it and asks again every second.

## When a part is off

- `pico/loop`, `pico/titles`, `pico/sessions` and `pico/workspaces` are optional. While one is off, its part of the page is empty.
- A list of the page that fails shows what it held, or nothing when its plugin is off. It is asked again every second until it answers.
