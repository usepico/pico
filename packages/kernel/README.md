# @usepico/kernel

Runs plugins: sets them up in `requires` order, registers their actions and hook handlers, and runs each call and hook under its timeout.

Owns: the call chain, each plugin's on or off status with its reason, and the timeouts: 1 second per setup, 5 seconds per call unless the caller, handler or action sets one, and 10 seconds per hook handler unless it sets one.

Rules for other plugins:

- A setup that needs more than a second forks its work into its scope, or starts it from a `pico/kernel/started` handler.
