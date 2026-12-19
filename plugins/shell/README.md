# @usepico/shell

Runs shell commands for a session's model; a command still running after a short wait becomes a job whose report arrives as a notice.

Owns: the command directories `<session>/<job id>/` in its data directory, with `meta.json` and the output in `out`, and `live/<job id>` for each unsettled command of a session, which it takes back after a restart.
