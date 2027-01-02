# Which sessions show

## Which sessions are listed

- The list has root sessions and drafts. A child session is not in it.
- A session is in No workspace only when `pico/workspaces/of` and `pico/sessions/parent` both say it has no workspace and no parent. A session that pico has not answered for, or that is a child or in an archived workspace, is not in it.
- The list leaves out the sessions that `pico/loop/states` says are archived. While `pico/loop` is off it lists every session except child sessions.
- A session archived keeps its pin. One in a closed workspace shows nothing.

## Times

- Outside Pinned, which keeps the order of the pins, the list orders and labels sessions by the `lastMessage` of `pico/loop/states`, and a session without one by its creation time.
- A message is an input the user sent, or the end of a run that is Done, WaitingForUser or Failed. A notice, a stop, or opening a session does not move the time.
- The label is the floor of the age: now under a minute, then minutes, hours, days, and weeks from 7 days.
- The window keeps the times and the marks, so they are there while pico is away.

## Marks

- A mark comes from `pico/unread`: Needs you, Paused, Running, Failed or Unread.
- A failed session leaves Needs you once you have seen the failure, because `pico/unread` then clears its mark.
- A session that comes back from the archive has the mark it had when it was archived until the next list of `pico/unread` comes, whether or not it holds the session, or two seconds pass. `pico/unread` lists no archived session.
