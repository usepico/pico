# @usepico/fold

Shortens later model requests to the inputs and the last reply of each completed run, and keeps a session's memory entries, which the model writes, forgets and reads through tools, and ends each model request with a notice of the entries the request can see.

Owns: the system prompt's part about ended runs, the `memory_versions` table in `memory.db`, the `memory` tool group, and the terms memory entry and version.

Rules for other plugins:

- A version belongs to the newest entry its session had when it was written; a request whose init handlers leave that entry out shows no such version in its notice.
