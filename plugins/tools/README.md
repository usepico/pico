# @usepico/tools

Turns the tool groups plugins expose into the tools a session's model sees, and runs each tool call through the action behind it.

Owns: the hook `pico/tools/expose`, the terms tool group, eager tool, deferred tool and context field, resume action, and the model's `tool_search` and `tool_run` tools.

Rules for other plugins:

- Give a tool `resume` only when its action tells what became of an earlier call, or may safely run again. A tool without `resume` gets the loop's "no result was recorded" text after a restart.
