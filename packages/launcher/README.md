# @usepico/launcher

Builds two Rust binaries: `pico` hands each command to the home's installed `pico-runtime`, and `pico-launcher` keeps the home's daemon running and tries a staged version before it becomes current.

Owns: the `pico-launcher` command line and the exit codes in `src/exit.rs`; in the home, `versions/<version>/`, `state/launch.json` with the current, previous, staged and running versions, `state/launcher.json` with the launcher's process and its daemon's, the locks `state/launcher.lock`, `state/launch.json.lock` and `state/stage.lock`, and `state/launch.log`.
