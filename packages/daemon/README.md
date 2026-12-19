# @usepico/daemon

Runs pico on one home: holds the home's lock, starts the plugins through `@usepico/host`, and exits with a code `pico-launcher` acts on.

Owns: `state/daemon.lock` and `state/plugins-loaded.json` in the home and the `pico/daemon` plugin.
