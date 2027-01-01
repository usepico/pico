# The rewind entry

A rewind is one entry of kind `rewind` in the session's transcript. It never changes or deletes the entries it hides.

```json
{ "kind": "rewind", "data": { "input": 6 } }
```

Written at seq 14, it hides the entries from seq 6 up to 13. Several rewinds hide the union of their ranges.

- `rangesOf(entries)` turns the `rewind` entries among `entries` into ranges of hidden seqs. `hiddenFrom(ranges, seq)` answers the lowest first seq of a range that hides `seq`, or `undefined`. Both are exported from `@usepico/rewind/api`.
- `visibilityOf(ranges, entry)` says whether a request shows `entry`: `hidden`, `shown`, or `start-taken-back`. A notice whose own seq is hidden is still `shown` when its `start` is not hidden, and a notice that is not hidden but whose `start` is gets `start-taken-back`. `pico/rewind` adds one line to such a notice in the request and leaves the stored entry as written.
- A plugin whose work covers hidden entries treats them as gone. `pico/compaction` drops a summary when a rewind written while it was being made reaches back to an entry the summary covers.
- A plugin that does not depend on `pico/rewind` can read the `rewind` entries itself, as `pico/ask` does.
