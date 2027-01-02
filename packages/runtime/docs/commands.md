# Commands

`usepico --home <home> <command>`. `usepico --help` lists the commands.

## pair

`usepico pair` prints what pairs a phone with the pico that runs for the home.

- It calls `pico/devices/offer` of that pico, so it replaces the link before it. It prints a QR code, the link, the host's name and when the link expires, then exits 0 without waiting for a phone.
- It prints nothing on stdout and exits 3 when no pico runs. It exits 1 when pico cannot be reached or `offer` fails.
- The code is drawn in black and white 256-colour escapes even when stdout is not a terminal.

`usepico pair --relay <address>` first turns on `pico/relay`, saves the address as `pico/relay/url`, and then does what `usepico pair` does, so a home needs no app to be reachable.

- It decides a bad address (exit 64) before it asks pico anything.
- It restarts pico, without asking, only when `pico/relay` was not running yet, and says so on stderr. Every progress line of that restart goes to stderr, so stdout holds only what `usepico pair` prints.
- When it saves an address that differs from the one saved before, it says on stderr that phones paired through the old address have to pair again.
- It exits 1 with the reason of the action that refused, such as `pico/daemon/switch` on an `enabled` it cannot change, or `pico/settings/save`.
- A rerun after a crash at any step finishes the work.

## plugins check and plugins install

- `usepico plugins check` runs the start's `package.json` check, type check and page build on the user's plugins. It exits 1 with the start's own lines for each plugin that fails one. It runs no plugin, so it cannot see an error thrown while a plugin loads, or code that ends the daemon. [User plugins](../../host/docs/user-plugins.md) has what a start checks.
- `usepico plugins install` runs the release's Bun in each folder of `user/plugins/` whose `package.json` lists a package, whatever `pico.toml` says. Bun's output goes to the terminal and Bun's cache to `cache/bun-install/`, unless `BUN_INSTALL_CACHE_DIR` is set.
- A start and a check never use the network. An install does.
- Bun runs the install scripts of the packages on its built-in trusted list, such as esbuild, and blocks those of others with "Blocked N postinstalls". To allow one, list the package in `trustedDependencies` in the plugin's `package.json`, which replaces Bun's built-in list for that folder, and run install again.
- A signal ends either command with exit 130, not 0.

## restart and update

- `usepico restart` hands its stop and start to a helper in its own process group. Once the restart has begun to stop pico, a signal to the caller does not end it and pico comes back. A Ctrl-C, a closed terminal or the end of a repl cell's process group is such a signal. Before that point, pico keeps running as it was. `usepico update` does the same.
- While pico runs, `usepico restart` and `usepico update` read `user/pico.toml` first, with the plugins of every release the launcher may start. For `restart` those are the home's current version and a staged one. For `update` they are the current version and the new one. When a start would fail on the file, they exit 78 with the file and the problem, before they stop pico or stage a version, and pico keeps running. With pico stopped they check nothing: `restart` starts pico, which runs restricted when its normal starts fail.
- `start` and `restart` wait while pico-launcher keeps starting: each failed start gives the wait 2 more minutes. When pico-launcher rolls a new version back, they print each start of it with its problems or last lines on stderr once the old version is ready, and exit 0. `update` then exits 1. The record is `state/rolled-back.json`, mode 0600, and a later rollback replaces it.
