# @usepico/context-window-ui

Shows a ring and a percentage beside a composer's model picker that say how full the context window of the session's model is, from the numbers of `pico/compaction/context`.

Owns: the control `pico/context-window-ui/meter` that it adds to `pico/composer-ui`'s controls hook, and the theme token `pico-context-window-ui-warning`, the color of the meter above the line where pico compacts on its own.

Rules for other plugins:

- The meter compares and divides the tokens `pico/compaction/context` sends and states no share of its own, so the line where it warns is always the one `pico/compaction` compacts at. A plugin that changes when pico compacts changes it there.
- The meter shows nothing, and takes no room in the row, for a session with no reply in its conversation, including a draft that pico does not have yet. It takes the draft's place with its first reply without a reload.
- Display only: a click, Enter or Escape on the meter changes nothing in the session. Its tooltip closes on Escape.
- The window stays off without `pico/compaction` or `pico/composer-ui`, and the row has no meter then.
- A theme plugin restyles the warning through the token. A plugin that wants the meter gone or elsewhere in the row changes the controls hook.
