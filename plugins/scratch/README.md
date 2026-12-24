# @usepico/scratch

Gives each session a scratch directory, tells the session's model to put temporary files there instead of `/tmp`, and removes the directory when the session is deleted or has been archived for 3 days.

Owns: `<home>/data/@usepico/scratch/<session id>/`, the system prompt's part that names it, and the term scratch directory.
