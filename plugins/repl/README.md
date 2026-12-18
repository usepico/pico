# @usepico/repl

Runs TypeScript cells in a Bun process per session that lives across cells, where a cell calls the session's tools.

Owns: the `repl` tool group and each session's kernel process.
