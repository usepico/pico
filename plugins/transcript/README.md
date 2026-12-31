# @usepico/transcript

Stores every session and its entries in SQLite, and streams each entry once it is committed. Every other plugin reads and writes conversations through it.

An entry has a `seq`, its number across all sessions, and an optional `key` that the writer picks and that is unique in its session. `S1` stands for a session's id:

```
create S1 in /work            →  Created
write an input with key in-1  →  Written, seq 1
write the same key again      →  Duplicate, seq 1
read S1                       →  seq 1, input, key in-1, {"text":"hi"}
delete S1                     →  Deleted
create S1 again               →  Deleted
```

## How it behaves

- A session has an id and a working directory. An entry has a `kind` and `data` that this plugin never reads.
- Deleting a session deletes its entries. The plugin keeps a mark for it, the id and the time, in `deleted-sessions`.
- The mention type `pico/transcript/session` expands to the session's id, also when the session is deleted.

## Watch out

- A deleted session's id is never a session again: `create` answers `Deleted` for it, for ever. Never reuse an id. Take a new one when `create` answers `Deleted`.
