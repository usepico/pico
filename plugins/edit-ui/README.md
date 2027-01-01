# @usepico/edit-ui

Shows the model's `edit` calls in the conversation as a diff.

![An opened edit call: the path and one line replaced](docs/edit.png)

## How it behaves

- Open the edit call in the folded work row to see the path, then the changed lines with the line numbers and signs that `pico/files-tools` stored.
- The diff is drawn by [`diff-ui`](../diff-ui/README.md).
- It draws only an `edit` call that `files-tools` carried out, that succeeded and that has a readable diff. Every other call of `edit` shows as [`conversation-ui`](../conversation-ui/README.md) draws a tool call: its name, input and result as text.

## Watch out

- edit-ui is off while `diff-ui` is off, which `files-ui` being off causes. Every `edit` call then shows as text.
- A plugin that draws `edit` differently drops this plugin's entry from the `tools` hook. The hook's description in [src/api.ts of conversation-ui](../conversation-ui/src/api.ts) says how.
