# @usepico/daemon

Runs pico for one home, the folder with pico's data (`~/.pico-next` by default). It starts the plugins, keeps running until it is stopped or told to restart, and is what `pico-launcher` keeps alive.

It prints a row for each plugin, with its package, its name, and on or off with the reason, then says it is ready. `…` marks the rows cut here:

```sh
usepico --home "$home" daemon
```

```
@usepico/aside              pico/aside              on
…
pico-daemon ready
```

## How it behaves

- A second daemon on a home whose `state/daemon.lock` is held exits 75.
- `pico-daemon ready` tells `pico-launcher` the start worked. The launcher stops a daemon that has not printed it after 90 seconds.
- When a `pico/kernel/start-check` handler leaves a problem, or `pico.toml` cannot be accepted, the daemon writes it to `state/start-refused.json` and exits 79.
- The launcher starts `usepico daemon --restricted` at once after a normal start exits 79, and after two normal starts that ended by themselves. It reads no `pico.toml`, runs a fixed set of pico's own plugins and no user plugin, and tells how the normal starts ended, from `state/failed-starts.json`.
- The same exit 79 comes when `@usepico/profiles` is on and fails to start, as [pico.toml](../host/docs/pico-toml.md) says. A restricted start of the current version refused again ends the launcher with 79. One of a new version on trial that fails is rolled back.
- The `pico/daemon` plugin restarts pico, turns plugins on and off in `pico.toml`, and serves a client the page for its shell, the phone's or the desktop's, file by file, without the desktop window's own code. `src/api.ts` describes each action.

## Watch out

- A plugin turned on or off with `pico/daemon/switch` changes only at the next start.
