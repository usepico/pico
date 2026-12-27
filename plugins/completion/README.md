# @usepico/completion

Sends one model request for a session and records in the session what the reply used.

Owns: the `completion` entry kind, with the caller's purpose, the model and the reply's usage or error.

Rules for other plugins:

- A plugin that needs one reply from a model for a session calls `pico/completion/run`, not `pico/models/reply`, so the session records what the reply used. Only `pico/loop` sends requests of its own.
- `pico/completion/run` keeps no conversation and runs no tool. A caller that continues a session's conversation renders it with `pico/loop/render` first and sends the messages again with each call.
- `runRefusingTools` of `@usepico/completion/api` is the call that answers every tool call of a reply as refused, with the caller's text, and asks once more.
- A plugin that reads a session's entries leaves `completion` entries out of what it shows or sends to a model.
