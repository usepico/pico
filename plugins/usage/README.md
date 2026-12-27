# @usepico/usage

Keeps one row per model request, read from the plugins that know of requests, and sums the rows by day, session, folder, source, purpose or model.

Owns: the term source, the plugin that gave a record, the hook `pico/usage/sources`, the read contract `readUsage` that every source builds its read action from, and the usage database.

Rules for other plugins:

- A plugin that sends model requests and records each one adds a read action built from `readUsage` to `pico/usage/sources`. It does not require `pico/usage`, so turning `pico/usage` off turns nothing else off.
- Nothing tells `pico/usage` about a request. It reads every source when a report is asked and just before a session is deleted, and a session deleted while `pico/usage` is off loses the requests of it that no read has stored.
- A row stays after its session is deleted, which is why a record carries the session's cwd.
