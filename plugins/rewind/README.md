# @usepico/rewind

Takes a session back to before one of its messages. Later requests to the model leave out that message and everything after it, and the transcript keeps every entry.

What the model is sent before and after you rewind to the second message and send a new one:

```
Before
  user       Move billing to Postgres
  assistant  Done. All 14 tests pass.
  user       Add a nightly backup
  assistant  Added backup.sh.
  user       Now restore one to check it

You rewind to "Add a nightly backup", then send "Use pg_dump instead".

After
  user       Move billing to Postgres
  assistant  Done. All 14 tests pass.
  user       Use pg_dump instead
```

## How it behaves

- A job's report that arrives after a rewound message stays when the job started before it. If the job started in the taken-back part, the model reads the report with a line saying so.
- Rewinding writes a `rewind` entry. The messages and replies it hides stay in the transcript, and requests leave them out.
- You can rewind again, to an earlier message. Rewinding to a message that is already left out changes nothing.
- While the session is working on a reply, rewinding answers `Busy` and writes nothing.
- Other plugins that read the transcript read [the rewind entry](docs/entry.md).

## Watch out

- Rewinding undoes nothing outside the transcript. Files the model changed after that message stay changed.
