# @usepico/sessions

Lets a session's model start child sessions that work on a prompt in the background and report the final reply of each of their runs back as a job, and gives the desktop window a tree of workspaces and their root sessions and a chat with one session.

Owns: the `children` and `open` tables in `sessions.db`, the terms parent, child and root session, the `sessions` tool group, and the Features `pico/sessions/tree` and `pico/sessions/chat`.
