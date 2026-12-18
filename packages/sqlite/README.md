# @usepico/sqlite

Opens a plugin's SQLite database once per process, with pico's pragmas, and runs its migrations.

Owns: the pragmas every pico database opens with: incremental auto-vacuum, WAL, `synchronous = FULL` and foreign keys.
