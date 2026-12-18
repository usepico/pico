# @usepico/daemon

Runs pico on one home: holds the home's lock, starts the plugins through `@usepico/host`, and exits with a code `pico-launcher` acts on.

Owns: `state/daemon.lock` and `state/plugins-loaded.json` in the home, the `pico/daemon` plugin, and the exit codes.

Rules for other plugins:

- The exit codes in `src/exit-code.ts` mirror `packages/launcher/src/exit.rs`; change both together.
