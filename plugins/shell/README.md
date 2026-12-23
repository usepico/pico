# @usepico/shell

Runs shell commands for a session's model; a command still running after a short wait becomes a job whose report arrives as a notice.

Owns: the `shell` tool group, and each command's directory in its data directory, `<session>/<job id>/` or, without a session, `_/<job id>/`, with the process id in `pid`, the whole output in `out` and how the command ended in `exit`.
