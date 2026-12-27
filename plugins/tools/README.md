# @usepico/tools

Turns the tool groups plugins register into the tools a session's model sees, and runs each tool call through the action behind it.

Owns: the hooks `pico/tools/register` and `pico/tools/session-tools`, the terms tool group, eager tool, deferred tool, context field and resume action, and the model's `tool_search` and `tool_run` tools.

Rules for other plugins:

- A tool keeps the name its plugin registers. Two tools with one name refuse the start, `tool_search` and `tool_run` included, and no plugin has precedence.
- A tool whose name is known only while pico runs registers one tool that an action of the plugin serves.
