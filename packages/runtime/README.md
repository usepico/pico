# @usepico/runtime

Runs the daemon, starts, stops and reports on a home's pico, and builds a release from a checkout, stages it and restarts the home's pico, all from the source in the release it is part of.

Owns: the command line behind `pico`, including `pair`, `plugins check` and `plugins install` and `daemon --restricted`, which only pico-launcher passes, and `release.json`, which holds a release's version, and `logs/launcher.log` in the home, the output of the launcher and the daemon.

Rules for other plugins:

- `pico pair` calls `pico/devices/offer` of the pico that runs for the home, so it replaces the link before it, and prints a QR code, the link, the host's name and when the link expires, then exits 0 without waiting for a phone. It prints nothing and exits 3 when no pico runs, and 1 when pico cannot be reached or offer fails. The code is drawn in black and white 256-colour escapes even when stdout is no terminal.
- `pico plugins check` runs the start's package.json check, type check and page build on the user's plugins, and exits 1 with the start's own lines for each plugin that fails one. It runs no plugin, so it cannot see an error thrown while a plugin loads, or code that ends the daemon.
- `pico plugins install` runs the release's Bun in each folder of `user/plugins/` whose `package.json` lists a package, `pico.toml` aside, with Bun's output on the terminal and Bun's cache in `cache/bun-install/` unless `BUN_INSTALL_CACHE_DIR` is set. A start and a check never use the network; an install does. Bun runs the install scripts of the packages on its built-in trusted list, such as esbuild, and blocks those of others with "Blocked N postinstalls". To allow one, list the package in `trustedDependencies` in the plugin's `package.json`, which replaces Bun's built-in list for that folder, and run install again.
- A signal ends either command with exit 130, not 0.
- `pico restart` hands its stop and start to a helper in its own process group. Once the restart has begun to stop pico, a signal to the caller (Ctrl-C, a closed terminal, the end of a repl cell's process group) does not end it and pico comes back; before that, pico keeps running as it was. `pico update` gets this too.
- `pico restart` and `pico update` read `user/pico.toml` first, with the plugins of every release the launcher may start: the home's current version and a staged one, or for `pico update` the current version and the new one. When a start would fail on it, they exit 78 with the file and the problem, before they stop pico or stage a version, and pico keeps running. `pico update` checks only while pico runs.
