# @usepico/shell

Runs shell commands for a session's model; a command still running after a short wait becomes a job whose report arrives as a notice.

Owns: the `shell` tool group, and each command's directory `<session>/<job id>/` in its data directory, where `out` holds the command's whole output.
