# @usepico/pins

Keeps the sessions you pinned, in the order you pinned them. The list is the same on all your devices.

Three sessions, A, B and C. Each line pins or unpins one, then shows the list:

```
pin { session: B, pinned: true } → Changed; list: [B]
pin { session: A, pinned: true } → Changed; list: [B, A]
pin { session: B, pinned: true } → Unchanged; list: [B, A]
pin { session: B, pinned: false } → Changed; list: [A]
pin { session: B, pinned: true } → Changed; list: [A, B]
```

## How it behaves

- Pinned sessions come oldest pin first. Pinning a pinned session keeps its place. A session unpinned and pinned again goes to the end.
- An archived session keeps its pin. A deleted session loses it.
- Pins are saved in `pins.db` in the plugin's data directory.
- [workspaces-ui](../workspaces-ui/README.md) shows the pinned sessions in a group called Pinned.
