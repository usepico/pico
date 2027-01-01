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
- When a `pico/kernel/start-check` handler leaves a problem, the daemon writes it to `state/start-refused.json` and exits 79. The launcher then starts `usepico daemon --restricted`, which starts no user plugin and tells why.
- The same exit 79 comes when `@usepico/profiles` is on and fails to start, as [pico.toml](../host/docs/pico-toml.md) says. `pico-launcher` starts the restricted daemon after a 79 only in a normal run; a restricted start refused again ends the launcher with 79.
- The `pico/daemon` plugin restarts pico, turns plugins on and off in `pico.toml`, and serves the phone app its page file by file. `src/api.ts` describes each action.

## Watch out

- A plugin turned on or off with `pico/daemon/switch` changes only at the next start.
