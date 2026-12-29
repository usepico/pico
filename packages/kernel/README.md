# @usepico/kernel

Runs plugins: sets them up in `requires` order, registers their actions and hook handlers, and runs each call and hook under its timeout.

Owns: the call chain, each plugin's on or off status with its reason, and the default timeouts of setups, calls and hook handlers.

Rules for other plugins:

- A setup that needs more than 10 seconds forks its work into its scope, or starts it from a `pico/kernel/started` handler.
