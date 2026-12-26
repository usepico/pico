# @usepico/kernel-api

Gives plugins the API they are written against: actions and hooks, the plugin definition, the services setup and handlers get, and the kernel's own hooks.

Owns: plugin names `<scope>/<name>`, action and hook names `<scope>/<name>/<key>`, the hook stages, and and the `pico/kernel/action-call`, `pico/kernel/started` and `pico/kernel/start-check` hooks.

Rules for other plugins:

- A hook runs its handlers stage by stage: `init`, `extend`, `filter`, `final`. Within a stage they run by plugin name, and one plugin's handlers in the order it registered them; there is no other priority.
- `init` decides what the value is made of and may add, remove or change anything; an init handler does not rely on another's result.
- `extend` only appends to the value and keeps what is there.
- `filter` only removes or changes what is there, whole items or parts of them, and sees all that init and extend produced; a filter handler's result does not depend on what another filter handler removed or changed.
- `final` sees the finished value and returns it unchanged, or fails. It may start background work but does not wait for it.
- Whoever runs a hook names in `plugins` whose handlers run: some plugins, or `"all"` for every plugin that is on, the ones `Kernel.plugins` lists. A name that is not on adds nothing.
- Register handlers in setup. A handler that fails, runs past its timeout or returns a value the hook's schema rejects is skipped when the hook has `onFailure: "skip"`, and stops the hook with a failure when it has `"fail"`.
