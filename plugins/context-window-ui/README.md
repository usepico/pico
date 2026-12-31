# @usepico/context-window-ui

Shows a ring and a percentage beside a composer's model picker that say how full the context window of the session's model is, from the numbers of `pico/compaction/context`. Its tooltip adds the session's estimated cost, which it asks `pico/stats` for when the tooltip opens and leaves out when `pico/stats` is off or has no cost for the session.

Owns: the control `pico/context-window-ui/meter` that it adds to `pico/composer-ui`'s controls hook, and the theme token `pico-context-window-ui-warning`, the color of the meter above the line where pico compacts on its own.

Rules for other plugins:

- The meter compares and divides the tokens `pico/compaction/context` sends and states no share of its own, so the line where it warns is always the one `pico/compaction` compacts at. A plugin that changes when pico compacts changes it there.
- It does not require `pico/stats`, so turning `pico/stats` off turns off only the cost line.
- A theme plugin restyles the warning through the token. A plugin that wants the meter gone or elsewhere in the row changes the controls hook.
