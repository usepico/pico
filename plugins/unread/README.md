# @usepico/unread

Keeps how far the user has read each session, one position for all their devices, and streams the mark each session that needs a look gets from it.

Owns: the terms position and mark, and the unread database.

Rules for other plugins:

- Nothing depends on this plugin. A client that wants only whether a session runs or waits for the user reads `pico/loop/states`, which works with this plugin off.
- A session that ended while this plugin was off, and had already ended before it was first on, counts as read.
