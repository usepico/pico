# @usepico/daemon

Runs pico on one home from the release it is in: holds the home's lock, starts the plugins through `@usepico/host`, and exits with a code `pico-launcher` acts on.

Owns: the `pico/daemon` plugin, the line `pico-daemon ready` it prints once the plugins have started, and, in the home, `state/daemon.lock` and `state/plugins-off.json`, the plugins that a problem turned off at the start of the daemon whose pid it names.
