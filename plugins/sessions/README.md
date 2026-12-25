# @usepico/sessions

Lets a session's model start child sessions that work on a prompt in the background and report the final reply of each of their runs back as a job.

Owns: the `sessions` tool group, the hook `pico/sessions/spawned`, and the terms parent, child, root session and settled.
