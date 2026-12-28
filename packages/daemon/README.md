# @usepico/daemon

Runs pico on one home from the release it is in: holds the home's lock, starts the plugins through `@usepico/host`, and exits with a code `pico-launcher` acts on.

Owns: the `pico/daemon` plugin, with the page of the phone shell that the phone app fetches file by file, the line `pico-daemon ready` it prints once the plugins have started, and `state/daemon.lock` and `state/start-refused.json` in the home, and exit code 79.

Rules for other plugins:

- The daemon exits 79 when a `pico/kernel/start-check` handler left a problem, and writes the problems to `state/start-refused.json`, with mode 0600, replaced by rename or else overwritten in place. `daemon --restricted` reads that file for the reason its user plugins are off, and starts no user plugin.
- `pico/daemon/plugins` and `page/current.json` describe the start and never change while pico runs. What `pico/daemon/switch` writes to `user/pico.toml` shows only in `pico/daemon/switches` until the next start.
- `pico/daemon/restart` reads `user/pico.toml` as a start of this release would, and answers `Refused` with the file and the problem, ending nothing, when the start would fail on it. It does not check a version staged while pico runs: a start of that version that exits 78 backs off and rolls back.
- The daemon exits 79 when the host refuses a start because `@usepico/profiles` is on and does not start itself; a restricted start refuses it again, and the launcher then quits with 79.
