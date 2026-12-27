# @usepico/usage

Keeps one row per model request, read from the plugins that know of requests, and sums them by day, session, folder, source, purpose or model.

Owns: the term source (the plugin that gave a record), the hook `pico/usage/sources`, the read contract `readUsage` and the usage database.

Rules for other plugins:

- A plugin that sends model requests and keeps a record of each adds a read action built from `readUsage` to `pico/usage/sources`, and does not require `pico/usage`. pico/usage reads it when a report is asked and before a session is deleted; nothing tells pico/usage about a request.
- A session deleted while pico/usage is off loses the requests no report read yet. A source reads what is left in the transcript when pico/usage is turned on again.
