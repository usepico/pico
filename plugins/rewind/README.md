# @usepico/rewind

Takes a session back to before one of its messages. Later requests to the model leave out that message and everything after it, and the transcript keeps every entry.

A session with three messages, rewound to the second (entries by seq, then what the model is sent after a fourth message):

```
2   input   Move billing to Postgres
6   input   Add a nightly backup
10  input   Now restore one
14  rewind  {"input":6}

user: Move billing to Postgres
assistant: move billing to postgres
user: Use pg_dump instead
```

## How it behaves

- Rewinding to message 6 writes the `rewind` entry at seq 14. Entries 6 to 13 stay in the transcript and are left out of requests.
- You can rewind again, to an earlier message. Rewinding to one that is already left out changes nothing.
- While the session has a run open, rewinding answers `Busy` and writes nothing.
- Other plugins that read the transcript read [the rewind entry](docs/entry.md).

## Watch out

- Rewinding undoes nothing outside the transcript. Files the model changed after message 6 stay changed.
