# @usepico/loop

Runs a session: sends its inputs and entries to the session's model, runs the tool calls of each reply, and writes each step to the transcript.

Owns: the entry kinds `model`, `input`, `run-start`, `model-result`, `tool-result`, `resume`, `wait-for-user`, `run-end` and `archive`, the hooks `plugins`, `request`, `reply`, `tool-call`, `resume-tool-call`, `archived` and `deleted` under `pico/loop/`, and the terms run, input, notice, archived and plugin on for a session.

Rules for other plugins:

- `pico/loop/usage` is a source of `pico/usage`: it answers a record for each model reply with usage, with the purpose `chat`.
- Whether a session waits for the user is decided by `turnAfter` of `@usepico/loop/api`, which folds the session's entries in seq order. A plugin that needs the answer folds with it and does not read `wait-for-user`, `run-end` and `input` entries on its own, so that every window and plugin agrees.
