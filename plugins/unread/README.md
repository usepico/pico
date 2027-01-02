# @usepico/unread

Marks the sessions that need a look: waiting for you, paused after a restricted start, running, failed, or finished with a reply you have not read. Where you stopped reading each session is the same on all your devices.

The mark of one session as you send a message, wait for the reply and read it:

```
You send a message  →  running
The run ends        →  unread
You read the reply  →  no mark
```

## How it behaves

- `pico/unread/list` leaves out a session that needs no look, and an archived one.
- Reading clears the unread and failed marks on all your devices. Your position in a session, the last entry you have seen, only moves forward. Needs you clears when you answer, not when you look.
- [workspaces-ui](../workspaces-ui/README.md) shows the marks as Needs you, Paused, Running, Failed and Unread.
- Positions are saved in `unread.db` in the plugin's data directory.
- Other plugins do not depend on it. A client that needs only whether a session runs or waits reads `pico/loop/states`, which works while this plugin is off.

## Watch out

- A run that ended before the plugin was first on counts as read. A run that ends while it is off is unread once it is on again.
- Report a position, with `pico/unread/read`, only when the user can see the entries. A client that reports when it opens a session clears marks nobody looked at.
