# @usepico/jobs

Records the work plugins run in the background for a session, lets the model list, wait for and cancel it, and delivers each job's report as a notice.

Owns: the term job, and the `jobs` tool group. Deleting a session deletes its jobs and their reports; archiving it keeps them.

Rules for other plugins:

- The plugin that starts a job owns it and ends it with finish, also after a pico restart; pico/jobs ends a job itself only as cancelled, when the job's cancel action fails.
- A start answers NoSession and a finish answers NotFound when the session or the job is gone, as after a delete. Stop the work and forget the job; do not try again.
