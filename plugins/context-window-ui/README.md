# @usepico/context-window-ui

Shows a ring and a percentage beside a composer's model picker that say how full the context window of the session's model is, from the numbers of `pico/compaction/context`. Its tooltip adds the session's estimated cost, which the plugin's action `cost` sums from the session's own transcript when the tooltip opens, so it shows with `pico/stats` off. The line is left out when any request of the session that got a reply has no stored cost, since the sum would then understate.

Owns: the row item `pico/context-window-ui/meter` that it adds on the left of `pico/composer-ui`'s row hook, and the theme token `pico-context-window-ui-warning`, the color of the meter above the line where pico compacts on its own.

Rules for other plugins:

- The meter compares and divides the tokens `pico/compaction/context` sends and states no share of its own, so the line where it warns is always the one `pico/compaction` compacts at. A plugin that changes when pico compacts changes it there.
- A theme plugin restyles the warning through the token. A plugin that wants the meter gone or elsewhere in the row changes the row hook.
