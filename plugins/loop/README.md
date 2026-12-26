# @usepico/loop

Runs a session: sends its inputs and entries to the session's model, runs the tool calls of each reply, and writes each step to the transcript.

Owns: the entry kinds `model`, `input`, `run-start`, `model-result`, `tool-result`, `resume`, `run-end` and `archive`, the hooks `plugins`, `request`, `reply`, `tool-call`, `resume-tool-call`, `archived` and `deleted` under `pico/loop/`, and the terms run, input, notice, archived and plugin on for a session.

Rules for other plugins:

- A plugin that runs tool calls through `tool-call` also handles `resume-tool-call`, and a filter handler that edits one result edits both. After a restart, a call a handler cannot answer gets the loop's own failed result.
