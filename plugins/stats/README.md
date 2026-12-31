# @usepico/stats

Keeps records of what happened in pico, for the sessions that exist and the ones deleted since: sessions with their parent, inputs, runs, model requests and tool calls. It sums the requests and the costs stored with them with `report`, over everything or one session.

Owns: the terms source and record, the hook `pico/stats/sources`, the read contracts `readInputs`, `readRuns`, `readRequests` and `readTools` that a source builds its read actions from, and the database `stats.db` with one table per kind and the view `complete_since`, which holds for each kind the time since the database has every record, null when no deletion was missed. Once `pico/stats` has seen a source, every deletion it did not read that source for counts as missed, those from before it saw the source included; a plugin that was always off is not counted. The view is as of the last look of `pico/stats`, which follows a delete by moments.

Rules for other plugins:

- A plugin that records one of these kinds adds an item to `pico/stats/sources` for each kind, with a read action built from the kind's contract. It does not require `pico/stats`, so turning `pico/stats` off turns nothing else off.
- Nothing tells `pico/stats` about a record. It reads every source when a report is asked and just before a session is deleted. A session deleted while `pico/stats` or a source is off, or written to after that read, loses the records the database did not hold, and `complete_since` says since when.
- A source answers what it has already accepted. One that records in the background waits for the writes it has started before it reads, as `pico/completion` does.
- A record holds no message text, tool input or output, error message or title, and no path except a session's cwd. Rows stay after their session is deleted.
