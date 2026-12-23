# @usepico/launcher

Builds two Rust binaries: `pico` hands each command to the home's installed `pico-runtime`, and `pico-launcher` keeps the home's daemon running and tries a staged version before it becomes current.

Owns: the `pico-launcher` command line and the exit codes in `src/exit.rs`; in the home, `versions/<version>/`, `state/launch.json` with the current, previous, staged and running versions, and `state/launch.log`.
