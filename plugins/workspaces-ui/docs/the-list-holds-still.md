# The list holds still

While the pointer is over the list, a change of data moves nothing that is drawn, and the rows settle when the pointer leaves. Your own Pin and Unpin move a row at once.

## What stays

- A group or session keeps its place and its group, even when the data now puts it elsewhere.
- A drawn session stays drawn, and a folded one stays folded, also when it gets a mark or climbs into the first five.
- A session you archive keeps its place, so that Undo has a row to return to.
- What a row offers stays too. A session that pico had keeps the Pin or Unpin it was drawn with.

## What moves at once

- A session that is new to pico is drawn at once, in its group when that group is drawn already.
- A Pin or Unpin you make in this window moves the session at once, in whichever tree of the window you used.
- A click on a heading, on "Show N more", or a new choice of grouping applies at once.

## What waits

- A pin from another device waits for the pointer to leave, as a change of mark does.
- A group that a handler of the hook `pico/workspaces-ui/groups` adds while sessions ask waits for the pointer to leave, unless it holds a session that is new to pico.

The hook's description in [src/api.ts](../src/api.ts) has the complete rule for handlers.
