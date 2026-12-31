# @usepico/edit-ui

Shows each call of the model's `edit` tool in the conversation as a diff of the file, drawn by `pico/diff-ui`: the path, then the lines that changed with the line numbers and signs `pico/files-tools` stores.

Owns: the tool view type `pico/edit-ui/edit` and its ToolView.

Rules for other plugins:

- It draws only a call that succeeded with the action `pico/files-tools/edit` and a readable diff; every other call of `edit` shows as `pico/conversation-ui` draws it. A plugin that draws `edit` differently drops this plugin's entry from the `pico/conversation-ui/tools` hook in a later stage, or lists its own entry after it, which shows instead with a warning.
- It requires `DiffUiApi`, so with `pico/diff-ui` off, which `pico/files-ui` off causes, it is off too and `pico/conversation-ui` draws every `edit` call.
