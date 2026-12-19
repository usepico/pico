# @usepico/tools

Turns the tool groups plugins expose into the tools a session's model sees, and runs each tool call through the action behind it.

Owns: the terms tool group, eager tool, deferred tool and context field, and the model's `tool_search` and `tool_run` tools.

Rules for other plugins:

- A tool's description and input schema are its action's, so an action a plugin exposes is described for the model that calls it.
- An action exposed with context fields declares each one, `cwd` or `session`, as an optional input field of that name, so a caller that runs the action directly passes it or not.
