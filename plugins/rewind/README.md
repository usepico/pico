# @usepico/rewind

Lets you edit a message you sent, or go back to an earlier version of the conversation, and go on from there. The transcript keeps every version.

You edit "Add a nightly backup" into "Use pg_dump instead", then go back to the first version and send "Now restore one". The model reads:

```
Edited version                        First version again
  user       Move billing to Postgres   user       Move billing to Postgres
  assistant  Done.                      assistant  Done.
  user       Use pg_dump instead        user       Add a nightly backup
                                        assistant  Added backup.sh.
                                        user       The conversation went back to an earlier point.
                                                   Files are not restored with it, so they may have
                                                   changed in another version of the conversation.
                                                   Read a file again before you rely on what this
                                                   conversation says about it.
                                                   Now restore one
```

## How it behaves

- `pico/rewind/to` writes one `rewind` entry. Later requests hold the entries up to its place and what the session writes after.
- A place is the entry before one of your messages, the end of a version, or the newest entry when no run is open.
- A second call with the same id writes nothing and ends no run.
- A job report stays while its job started in the conversation. Plugins that read a session follow [the rewind entry](docs/entry.md).

## Watch out

- Files are not restored. The model is told once, and nothing else changes.
