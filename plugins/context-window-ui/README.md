# @usepico/context-window-ui

Shows how full the model's context window is, as a ring and a percentage beside the model picker.

![The message field with the meter at 62%](docs/meter.png)

## How it behaves

- The tooltip shows the tokens used of the window, as of the last reply, and the session's estimated cost. When pico does not know the window size, the meter shows the token count and no ring.
- The cost is summed from the session's own transcript when the tooltip opens, so it shows with `pico/stats` off. It is left out when a request that got a reply has no stored cost, since the sum would understate.
- The meter turns to the warning color above the line where pico compacts by itself. It takes that line from `pico/compaction`, so a plugin that changes when pico compacts changes it there.
- After a compaction it shows "–" until the next reply, and the tooltip says "Compacted. Updates after the next reply." instead of the numbers.

## Watch out

- A theme plugin restyles the warning with the token `pico-context-window-ui-warning`.
- A plugin that wants the meter gone, or elsewhere in the row, changes the `row` hook of [`composer-ui`](../composer-ui/README.md). The item is `pico/context-window-ui/meter`.
