# @usepico/launcher

Builds two Rust binaries: `usepico` hands each command to the home's installed release, and `pico-launcher` keeps the home's daemon running and tries a staged version before it becomes current.

Owns: the `pico-launcher` command line and the exit codes in `src/exit.rs`; in the home, `versions/<version>/`, a release that `scripts/release.ts` writes and that a stage moves in whole, the transpile cache `cache/transpiled/` of the Bun that runs it, `state/launch.json` with the current, previous, staged and running versions, `state/launcher.json` with the launcher's process and its daemon's, the locks `state/launcher.lock`, `state/launch.json.lock` and `state/stage.lock`, and `state/launch.log`, where a spawn of `daemon --restricted` after a daemon's exit 79 carries `restricted=true`.
