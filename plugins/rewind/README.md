# @usepico/rewind

Makes a session's conversation go on from an earlier point, including a point an earlier rewind left. Requests to the model hold the line that ends there, and the transcript keeps every entry.

What the model is sent when you edit the second message, then go back to where the first version ended:

```
Version 1              Version 2              Back to version 1, new message
  user  Move billing     user  Move billing      user  Move billing
  ai    Done.            ai    Done.             ai    Done.
  user  Add a backup     user  Use pg_dump       user  Add a backup
  ai    Added it.        ai    Done.             ai    Added it.
                                                 user  (files line) Restore one
```

## How it behaves

- `pico/rewind/to` writes one `rewind` entry saying the conversation goes on after a place. The log becomes a tree, and the conversation is one line of it.
- A place is the entry before a message of yours, the end of a version, or the newest entry when no run is open.
- A second call with the same id writes nothing and ends no run.
- After a return to an earlier version, the model reads once that files may have changed in another version.
- A job report stays while its job started on the conversation. [The rewind entry](docs/entry.md) holds the rule and the exports for plugins that read a session.

## Watch out

- Files are not restored. The model is told, and nothing else changes.
- A window that shows versions needs every rewind and message of the session, not only a page.
