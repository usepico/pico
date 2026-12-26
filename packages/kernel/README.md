# @usepico/kernel

Runs plugins: sets them up in `requires` order, registers their actions and hook handlers, and runs each call and hook under its timeout.

Owns: the call chain, each plugin's on or off status with its reason, the default timeouts of setups, calls and hook handlers, and `pico/kernel/start-check`, which lets a plugin refuse a start.

Rules for other plugins:

- A setup that needs more than a second forks its work into its scope, or starts it from a `pico/kernel/started` handler.
- A problem no single plugin can be blamed for, such as two plugins with one tool name, goes in a `pico/kernel/start-check` handler. A broken plugin fails its own setup instead.
