# @usepico/message-rail-ui

Shows a column of ticks on the right of a conversation, one for each message the user sent, that opens into a list of them when the pointer is on it and jumps to a message on a click.

Owns: the side item `pico/message-rail-ui/rail` that it adds to `pico/conversation-ui`'s sides hook on the right, and its SideView.

Rules for other plugins:

- A tick exists for each row of type `pico/conversation-ui/user` that the rows hook leaves, so a plugin that drops a user row drops its tick, and a plugin that adds one of that type gets one. The ticks come from the rows, never from the page, so messages far above the view have theirs.
- The current tick is the last user row at or before the row at the reading position that `pico/conversation-ui` gives as `at`, or the first user row when none comes before it. With fewer than 2 user rows the rail shows nothing and takes no room.
- A click jumps with `conversationAt` of `pico/conversation-ui` and its `align` of `start`, which puts the row just under the top of the view. A plugin that moves the item to the left puts the rail there.
