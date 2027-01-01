# The rewind entry

A rewind is one entry of kind `rewind` in the session's transcript. It never changes or deletes an entry.

```json
{ "kind": "rewind", "key": "rewind:01KDVDNAZ9GMVY4WD7SY5WWXR1", "data": { "after": 13 } }
```

Written at seq 14, it says the conversation goes on after seq 13. What it leaves out is everything that was left out as of seq 13, plus every entry between 13 and 14. A session's log is a tree of entries, and the conversation is one line of it.

```
6 input B   13 run-end   14 rewind { after: 5 }   15 input B2   20 run-end   21 rewind { after: 13 }   22 input D
```

The conversation at 22 is 1-5, 6-13 and 22. Version 1 of B is back and B2 is left out.

- `rangesOf(entries)` turns the `rewind` entries among `entries` into the ranges that the conversation leaves out. `rangesOf(entries, end)` gives the line that ends at `end`, and leaves out everything after it. `hiddenFrom(ranges, seq)` answers the first seq of the range that holds `seq`, or `undefined`.
- `visibilityOf(ranges, entry)` says whether a request shows `entry`: `hidden`, `shown`, or `start-taken-back`. A notice whose own seq is left out is still `shown` when its `start` is on the line. A notice that is on the line but whose `start` is not gets `start-taken-back`, and `pico/rewind` adds one line to it in the request.
- `versionsOf(entries, input)` lists the messages that stand at the same point as the message `input`, oldest first, each as `{ input, end }`. `end` is the newest entry that is no rewind among the entries below that message, so it is a place `pico/rewind/to` takes once no run is open. It needs every rewind and message of the session, the entry before each rewind, and the session's newest entry.
- A window that shows versions needs every rewind and message of the session, not only a page.
- All four are exported from `@usepico/rewind/api`. The entries must be in seq order, and a page from the middle of a session gives the right ranges only for its own entries.
- A plugin whose work covers left-out entries treats them as gone. `pico/compaction` drops a summary when the line no longer holds the newest entry its render had.
- A plugin that does not depend on `pico/rewind` can import these functions and read the `rewind` entries itself, as `pico/ask` and `pico/titles` do.
