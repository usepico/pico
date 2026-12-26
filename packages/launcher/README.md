# @usepico/launcher

Builds two Rust binaries: `pico` hands each command to the home's installed release, and `pico-launcher` keeps the home's daemon running and tries a staged version before it becomes current.

Owns: the `pico-launcher` command line and the exit codes in `src/exit.rs`; in the home, `versions/<version>/`, a release that `scripts/release.ts` writes and that a stage moves in whole, the transpile cache `cache/transpiled/` of the Bun that runs it, `state/launch.json` with the current, previous, staged and running versions, `state/launcher.json` with the launcher's process and its daemon's, the locks `state/launcher.lock`, `state/launch.json.lock` and `state/stage.lock`, and `state/launch.log`.

Rules for other plugins:

- A daemon that exits 79 refused its start. pico-launcher starts the same version again at once with `daemon --restricted`, once, unless that version is on trial; the next spawn after it is normal. A restricted daemon that exits 79 ends the launcher with 79. `state/launch.log` marks a restricted spawn with `restricted=true`.
