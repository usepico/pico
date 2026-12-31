# @usepico/titles

Gives each session a title. A model writes it from the session's first exchange when a client of pico/server started the session. Otherwise it is the first line of the first message, without Markdown marks.

Session one starts with `# Fix the **login** page`, a first line that keeps no marks. Session two gets a title from a caller:

```
set → {"_tag":"Set","title":"Plan the release"}
set again → {"_tag":"AlreadyTitled"}
list → [{"session":"01KDVDNA006WS0A7AS7VS1T4TR","title":"Fix the login page"},{"session":"01KDVDNA006WS0A7AS7VS1T4TS","title":"Plan the release"}]
```

## How it behaves

- A stored title is the entry kind `title` with the key `title`. Only this plugin writes it, once per session, and it never changes.
- The setting `pico/titles/model` names the model that writes titles. With none, the session's own model writes them.
- `pico/titles/list` streams every session's title. A title is null until the session's first message is written.
- A plugin that shows a session's name from entries it holds uses `titleIn` and `titleOf` of `@usepico/titles/api`, so its name is the one the daemon streams.

## Watch out

- Only a session that a client of pico/server started gets a model title. Any other session has its first line, or a title a caller set, such as the one `pico/sessions` gives a child.
