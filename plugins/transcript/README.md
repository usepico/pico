# @usepico/transcript

Stores sessions and their entries in SQLite and streams each entry once it is committed.

Owns: the terms session, entry, seq, kind and key, and a mark (id and time) for each deleted session.

Rules for other plugins:

- A deleted session's id is never a session again: create answers Deleted for it, for ever. Never reuse an id, and take a new one when create answers Deleted.
