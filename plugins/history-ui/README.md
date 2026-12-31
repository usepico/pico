# @usepico/history-ui

Adds the group Messages to the desktop window's search box: the messages whose text holds the words typed, each opening its session at that message.

Owns: the search box group `pico/history-ui/messages`, which answers only a query, is listed after every other group, and opens `conversationAt` of the message found.

Rules for other plugins:

- It needs `pico/history`, `pico/conversation-ui` and `pico/palette-ui`. With any of them off it is off and the group is not listed.
- It calls `pico/history/search` once, 120 ms after the last letter, for the first 10 messages in that action's order, and leaves out child sessions by the list `pico/sessions/children` streams. Without that list within half a second it searches every session. Archived sessions are searched.
- A row shows the snippet with the words marked, and the session's title as `pico/titles/list` gives it, "New session" while it has none, or no title while that list is not answered, followed by " · Archived" when `pico/loop/states` says the session is archived. Both lists wait together for up to half a second; a row whose list has not come by then stays without its title or mark until the next letter.
- While pico is not connected, or `pico/history` fails, the group shows the line for it and asks again every second.
