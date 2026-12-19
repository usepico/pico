# @usepico/jobs

Records the work plugins run in the background for a session, lets the model list, wait for and cancel it, and delivers each job's report as a notice.

Owns: the `jobs` table in `jobs.db`, the term job, and the `jobs` tool group.

Rules for other plugins:

- The plugin that starts a job owns it and ends it with finish, also after a pico restart; pico/jobs ends a job itself only as cancelled, when the job's cancel action fails.
- A job's cancel action takes `{ job }`, the job's id, stops the work and finishes the job as cancelled; a job whose work ended before the cancel reached it keeps the state it ended in. pico/jobs calls it when the model cancels the job and when the job's session is archived.
