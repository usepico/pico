# @usepico/transcript

Stores every session and its entries in SQLite, and streams each entry once it is committed. Every other plugin reads and writes conversations through it.

A session, an entry written twice with the same key, a write that expects an older end, and a deleted session whose id cannot come back (`S1` is a session id, `…` is a time):

```
create { id: S1, cwd: "/work" } → {"_tag":"Created"}
write input → {"_tag":"Written","seqs":[1]}
write input again → {"_tag":"Duplicate","key":"in-1","seq":1}
write if last is 0 → {"_tag":"Conflict","last":1}
read → {"entries":[{"seq":1,"session":"01KDVDNA006WS0A7AS7VS1T4TR","at":"…","kind":"input","key":"in-1","data":{"text":"hi"}}],"last":1}
delete → {"_tag":"Deleted"}
create after delete → {"_tag":"Deleted"}
```

## How it behaves

- A session has an id and a working directory. An entry has a `seq` that counts across all sessions, a `kind`, an optional `key` that is unique in its session, and `data` that this plugin never reads.
- Deleting a session deletes its entries. The plugin keeps a mark for it, the id and the time, in `deleted-sessions`.
- The mention type `pico/transcript/session` expands to the session's id, also when the session is deleted.

## Watch out

- A deleted session's id is never a session again: `create` answers `Deleted` for it, for ever. Never reuse an id. Take a new one when `create` answers `Deleted`.
