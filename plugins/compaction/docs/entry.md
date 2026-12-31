# The compaction entry

A compaction is one entry of kind `compaction` in the session's transcript. It never changes or deletes the entries it covers.

```json
{
  "kind": "compaction",
  "data": { "upTo": 9, "summary": "Billing runs on Postgres. backup.sh makes the nightly backup." }
}
```

- `upTo` is the seq of the newest entry the summary covers.
- The next request to the model sends one user message with the summary in place of every entry up to `upTo`, then the entries after it in order.
- A newer compaction replaces an older one. The newest one wins.
- The share of the window above which pico/compaction compacts by itself is fixed at 75%. Read `compactsAbove` from `pico/compaction/context` instead of repeating it.
