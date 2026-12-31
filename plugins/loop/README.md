# @usepico/loop

Runs a session: sends its inputs and entries to the session's model, runs the tool calls of each reply, and writes each step to the transcript.

Owns: the entry kinds `model`, `input`, `run-start`, `model-result`, `tool-result`, `resume`, `wait-for-user`, `run-end` and `archive`, the hooks `plugins`, `request`, `reply`, `tool-call`, `resume-tool-call`, `archived` and `deleted` under `pico/loop/`, the text helpers `bounded` and `boundedLine`, and the terms run, input, notice, archived and plugin on for a session.

Rules for other plugins:

- `pico/loop/inputs`, `runs`, `requests` and `tools` are sources of `pico/stats`: they answer a record for each input, ended run, model result (a failed one with its error's tag and no usage, the purpose `chat`) and tool result.
- Whether a session waits for the user is decided by `turnAfter` of `@usepico/loop/api`, which folds the session's entries in seq order. A plugin that needs the answer folds with it and does not read `wait-for-user`, `run-end` and `input` entries on its own, so that every window and plugin agrees. The turn it answers also holds `about`, what the newest question says.
