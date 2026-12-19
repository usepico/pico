# @usepico/loop

Runs a session: sends its inputs and entries to the session's model, runs the tool calls of each reply, and writes each step to the transcript.

Owns: the entry kinds `model`, `input`, `run-start`, `model-result`, `tool-result`, `resume`, `run-end` and `archive`, and the terms run, input, notice and archived.

Rules for other plugins:

- A plugin that runs work or keeps data for a session stops the work when the session is archived and deletes the data when it is deleted, in the `archived` and `deleted` hooks.
