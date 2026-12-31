# @usepico/titles

Gives each session a title. A model writes it after the first reply, for a session a client of pico/server started. Until then, and if that fails, it is the first line of the first message, without Markdown marks.

The title of two sessions. A caller can set one with `set`, once:

```
Session 1, first message "# Fix the **login** page"  →  title "Fix the login page"
Session 2, a caller sets "  Plan the\nrelease  "     →  Set, title "Plan the release"
Session 2, a caller sets "Another title"             →  AlreadyTitled, title stays "Plan the release"
```

## How it behaves

- A stored title is the entry kind `title` with the key `title`. Only this plugin writes it, once per session, and it never changes.
- The setting `pico/titles/model` names the model that writes titles. With none, the session's own model writes them.
- `pico/titles/list` streams every session's title. A title is null for a session that has no stored title and no message yet.
- A plugin that shows a session's name from entries it holds uses `titleIn` and `titleOf` of `@usepico/titles/api`, so its name is the one the daemon streams.

## Watch out

- Only a session that a client of pico/server started gets a model title. Any other session has its first line, or a title a caller set, such as the one `pico/sessions` gives a child.
