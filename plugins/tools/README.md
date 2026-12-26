# @usepico/tools

Turns the tool groups plugins expose into the tools a session's model sees, and runs each tool call through the action behind it.

Owns: the hook `pico/tools/expose`, the terms tool group, eager tool, deferred tool, context field and resume action, and the model's `tool_search` and `tool_run` tools.
