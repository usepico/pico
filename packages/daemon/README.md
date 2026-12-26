# @usepico/daemon

Runs pico on one home from the release it is in: holds the home's lock, starts the plugins through `@usepico/host`, and exits with a code `pico-launcher` acts on.

Owns: the `pico/daemon` plugin, the line `pico-daemon ready` it prints once the plugins have started, and `state/daemon.lock` and `state/start-refused.json` in the home, and exit code 79.

Rules for other plugins:

- The daemon exits 79 when a `pico/kernel/start-check` handler left a problem, and writes the problems to `state/start-refused.json`, written whole or not at all and removed first, so an older refusal is never shown. `daemon --restricted` reads that file for the reason its user plugins are off, and starts no user plugin.
