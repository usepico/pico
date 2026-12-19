# @usepico/sessions

Lets a session's model start child sessions that work on a prompt in the background and report the final reply of each of their runs back as a job.

Owns: the `children` and `open` tables in `sessions.db`, the terms parent, child and root session, and the `sessions` tool group.
