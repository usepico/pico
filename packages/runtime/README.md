# @usepico/runtime

The `usepico` command. It starts, stops and updates pico for a home, pairs a phone, and checks the plugins you wrote. A home is the folder with pico's data: `--home <dir>`, else `PICO_HOME`, else `~/.pico-next`.

`…` marks what differs on every run:

```sh
usepico --home "$home" start
usepico --home "$home" status
usepico --home "$home" stop
```

```
starting pico for …
waiting for the daemon to be ready
pico is running: launcher pid …, daemon pid …, version …
pico is running for …
launcher: pid …
daemon: pid …, ready
running: …
current: …
staged: none
stopping pico for …
pico stopped
```

## How it behaves

- `usepico update` fetches the files of the newest version that changed and restarts pico onto it; `--download` stops before the restart, and `--checkout <dir>` builds a checkout instead. See [commands](docs/commands.md#update).
- `usepico pair` prints a QR code and a link that pair a phone. `--relay <address>` first turns on pico's relay plugin with that address. It starts no relay of its own.
- `usepico plugins check` type-checks and builds your plugins as a start would, without running them. `plugins install` installs the npm packages they list.
- The commands, their exit codes and their limits are in [commands](docs/commands.md).
- `release.json` in a release holds its version. `logs/launcher.log` in the home holds the output of the launcher and the daemon, and is not the launcher's `state/launch.log`.

## Watch out

- `usepico daemon --restricted` is for `pico-launcher` alone. It starts a fixed set of pico's own plugins and no user plugin, and does not read `pico.toml`.
- A restart that has begun to stop pico goes on when its caller is interrupted.
