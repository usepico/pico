# @usepico/shell

Runs shell commands for a session's model; a command still running after a short wait becomes a job whose report arrives as a notice.

Owns: the `shell` tool group, and each command's directory in its data directory, `<session>/<command id>/` or, without a session, `_/<command id>/`: `meta.json` holds the command, its title when the model gave one, and the id of the tool call that ran it, `pid` its wrapper's process id, `out` its whole output, and `exit` how it ended, once that is recorded. Deleting a session stops its unfinished commands and removes its directory.
