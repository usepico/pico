# @usepico/jobs

Records the work plugins run in the background for a session, lets the model list, wait for and cancel it, and delivers each job's report as a notice.

Owns: the `jobs` table in `jobs.db`, the term job, and the `jobs` tool group.
