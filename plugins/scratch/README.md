# @usepico/scratch

Gives each session a scratch directory, tells the session's model to put temporary files there instead of `/tmp`, removes the directory when the session is deleted, and deletes the directories of sessions that have been archived for some days when `pico/scratch/prune` is called, which pico/retention does when its crons are on.

Owns: `<home>/data/@usepico/scratch/<session id>/`, the system prompt's part that names it, the term scratch directory, and `pico/scratch/prune`. An hourly sweep removes the directories of sessions that no longer exist and what an interrupted removal left, and nothing else.
