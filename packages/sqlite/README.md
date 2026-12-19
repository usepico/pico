# @usepico/sqlite

Opens a plugin's SQLite database once per process, with pico's pragmas, and runs its migrations.

Owns: the `effect_sql_migrations` table that records the migrations run in each database, and the pragmas every pico database opens with.
