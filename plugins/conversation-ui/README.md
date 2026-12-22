# @usepico/conversation-ui

Shows one session's conversation in the desktop window: the user's messages and the replies, with the work between them folded into one row.

Owns: the Features `pico/conversation-ui/conversation`, `pico/conversation-ui/row-list` and `pico/conversation-ui/row/<type>`, the rows hook `pico/conversation-ui/rows`, the term row, and the row types under `pico/conversation-ui/`.

Rules for other plugins:

- A UI plugin changes a conversation only through the rows hook, and draws the rows of its own types with a RowView it provides; a row of a type nobody draws shows as one line of text.
- A row type is `<plugin>/<name>`, named for the plugin that adds it.
- A daemon plugin whose UI plugin hooks into conversations requires `ConversationUiApi`.
