# @usepico/session-tools

Lets a session's model start child sessions with `session_spawn` and send them messages with `session_send`, on top of `pico/sessions`.

Owns: the `sessions` tool group and the tools `session_spawn` and `session_send`.

Rules for other plugins:

- A profile rule names the tools by their actions, `pico/session-tools/spawn` and `pico/session-tools/send`. A rule for `pico/sessions/spawn` or `pico/sessions/*` does not match them.
- `session_spawn` finds `pico/titles` and `pico/profiles` when they are on. Without `pico/titles` the child gets no title. Without `pico/profiles` a call with a profile is refused and one without starts the child.
- A script or plugin that starts a child calls `pico/sessions/spawn`, not these actions.
