# @usepico/runtime

Runs the daemon, starts, stops and reports on a home's pico, and builds a release from a checkout, stages it and restarts the home's pico, all from the source in the release it is part of.

Owns: the command line behind `pico`, including `plugins check` and `plugins install` and `daemon --restricted`, which only pico-launcher passes, and `release.json`, which holds a release's version, and `logs/launcher.log` in the home, the output of the launcher and the daemon.

Rules for other plugins:

- `pico plugins check` runs the start's package.json check, type check and page build on the user's plugins, and exits 1 with the start's own lines for each plugin that fails one. It runs no plugin, so it cannot see an error thrown while a plugin loads, or code that ends the daemon.
- `pico plugins install` runs the release's Bun in each folder of `user/plugins/` whose `package.json` lists a package, `pico.toml` aside, with Bun's output on the terminal and Bun's cache in `cache/bun-install/` unless `BUN_INSTALL_CACHE_DIR` is set. A start and a check never use the network; an install does. Bun runs the install scripts of the packages on its built-in trusted list, such as esbuild, and blocks those of others with "Blocked N postinstalls". To allow one, list the package in `trustedDependencies` in the plugin's `package.json`, which replaces Bun's built-in list for that folder, and run install again.
- A signal ends either command with exit 130, not 0.
- `pico restart` runs its stop and start in a helper process of its own process group and session, which the caller waits for and whose output and exit code it passes on. A signal that ends the caller, such as Ctrl-C, a closed terminal or the end of a repl cell's process group, ends only that wait, so pico still comes back. Anything that calls `pico restart`, `pico update` included, gets this.
