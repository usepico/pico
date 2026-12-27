# @usepico/loop

Runs a session: sends its inputs and entries to the session's model, runs the tool calls of each reply, and writes each step to the transcript.

Owns: the entry kinds `model`, `input`, `run-start`, `model-result`, `tool-result`, `resume`, `wait-for-user`, `run-end` and `archive`, the hooks `plugins`, `request`, `reply`, `tool-call`, `resume-tool-call`, `archived` and `deleted` under `pico/loop/`, and the terms run, input, notice, archived and plugin on for a session.

Rules for other plugins:

- `pico/loop/usage` is a source of `pico/usage`: it answers a record for each model reply with usage, with the purpose `chat`.
