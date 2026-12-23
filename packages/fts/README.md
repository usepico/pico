# @usepico/fts

Splits text and queries into words for SQLite FTS5's unicode61 tokenizer, with every CJK character a word of its own, and finds where a query's words stand in a text.

Owns: how text is split into indexed words, and how a query matches them.

Rules for other plugins:

- Index text only as `indexedText` splits it, and match it only with what `matchQuery` builds, in an FTS5 table with the default tokenizer; text indexed any other way matches CJK and marks differently.
