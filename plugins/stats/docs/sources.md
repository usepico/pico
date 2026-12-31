# Sources and completeness

A record is one row of a kind: `input`, `run`, `request` or `tool`. A source is a plugin that knows of records of some kinds. `pico/loop` is the source of all four, and `pico/completion` of `request`.

## Become a source

- Add one item to the hook `pico/stats/sources` for each kind you record: the kind, and a read action built from `readInputs`, `readRuns`, `readRequests` or `readTools` in `@usepico/stats/api`.
- Do not list `pico/stats` in `requires`. Then turning `pico/stats` off turns nothing else off.
- A source answers what it has already accepted. One that records in the background waits for the writes it has started before it reads, as `pico/completion` does.

## When records are read

Nothing tells pico/stats about a record. It reads every source when a report is asked, and just before a session is deleted. A session deleted while pico/stats or a source is off, or written to after that read, loses the records the database did not hold.

## The database

`stats.db` in the plugin's data directory has one table for each kind, and a table `sessions` with each session's id, working directory and parent. The view `complete_since` has a row for each kind with `since`, the time of the latest deletion for which that kind may be incomplete, and `null` when no deletion was missed.

- Once pico/stats has seen a source, every deletion it did not read that source for counts as missed, those from before it saw the source included.
- A plugin that was always off is not counted.
- The view is as of the last look of pico/stats, which follows a delete by moments.
