# @usepico/tools

Turns the tool groups plugins register into the tools a session's model sees, and runs each tool call through the action behind it.

Owns: the hooks `pico/tools/register` and `pico/tools/session-tools`, the terms tool group, eager tool, deferred tool, context field and resume action, and the model's `tool_search` and `tool_run` tools.
