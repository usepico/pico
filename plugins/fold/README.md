# @usepico/fold

Shortens later model requests to the inputs and the last reply of each completed run, and keeps a session's ledger entries, which the model writes, invalidates, searches across sessions and reads through tools, and ends each model request with a notice of the entries the request can see.

Owns: the system prompt's part about ended runs, the `ledger_versions` table, `ledger_words`, its FTS index of written versions, `ledger_shown`, the versions each session's latest model request showed, and `ledger_views`, the newest seq of that request, in `ledger.db`, the `ledger` tool group, and the terms ledger entry, current entry and version.

Rules for other plugins:

- A version belongs to the newest entry its session had when it was written; a request whose init handlers leave that entry out shows no such version in its notice.
