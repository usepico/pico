# @usepico/unread

Marks the sessions that need a look: waiting for you, running, failed, or finished with a reply you have not read. Where you stopped reading each session is the same on all your devices.

One session through a run, as a client of `pico/unread/list` sees its row:

```
while the run is open: {"session":"01KDVDNA006WS0A7AS7VS1T4TR","mark":"running","readThrough":0}
after the run ended: {"session":"01KDVDNA006WS0A7AS7VS1T4TR","mark":"unread","readThrough":0}
read through 5: {"_tag":"Read","through":5}
after the user read it: null
```

## How it behaves

- A session has no row when it needs no look, or is archived.
- Reading clears the unread and failed marks on all your devices. The position only moves forward. Needs you clears when you answer, not when you look.
- [workspaces-ui](../workspaces-ui/README.md) shows the marks as Needs you, Running, Failed and Unread.
- Other plugins do not depend on it. A client that needs only whether a session runs or waits reads `pico/loop/states`, which works while this plugin is off.

## Watch out

- A run that ended before the plugin was first on counts as read. A run that ends while it is off is unread once it is on again.
- Report a position only when the user can see the entries. A client that reports when it opens a session clears marks nobody looked at.
