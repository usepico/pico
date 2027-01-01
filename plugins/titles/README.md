# @usepico/titles

Gives each session a title: the first line of its first message, until a model writes a better one after the first reply. The model does so only when a client of pico/server, such as the app, sent that message.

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

- A model writes a title only when a client of pico/server sent the first message that is not a notice, and no title is stored. A session `pico/sessions` starts keeps the title its caller set.
- An edit of the first message makes the new message the first. A return to a version that holds the old one makes the old one the first again.
