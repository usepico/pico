# @usepico/runtime

Runs the daemon, starts, stops and reports on a home's pico, and builds a release from a checkout, stages it and restarts the home's pico, all from the source in the release it is part of.

Owns: the command line behind `pico`, including `plugins check` and `plugins install` and `daemon --restricted`, which only pico-launcher passes, and `release.json`, which holds a release's version, and `logs/launcher.log` in the home, the output of the launcher and the daemon.

Rules for other plugins:

- `pico plugins check` reports what a start would turn off among the user's plugins, with the start's own lines, and exits 1 when it finds one. It passes a plugin whose code would end the daemon, since it runs none.
- `pico plugins install` is the only step that uses the network. It runs the release's Bun in each folder of `user/plugins/` whose `package.json` lists a package, pico.toml aside, with Bun's cache in `cache/bun-install/` unless `BUN_INSTALL_CACHE_DIR` is set. It keeps Bun's default of running no install script of a dependency, which `trustedDependencies` in that `package.json` changes.
