# @usepico/launcher

The Rust binaries `pico`, which hands each command to the home's installed `pico-runtime`, and `pico-launcher`, which keeps the home's daemon running and tries a staged version before it becomes current.

Owns: in the home, `versions/<version>/`, `state/launch.json` with the current, previous, staged and running versions, the locks `state/launcher.lock`, `state/launch.json.lock` and `state/stage.lock`, `state/launch.log`, and the exit codes in `src/exit.rs`.
