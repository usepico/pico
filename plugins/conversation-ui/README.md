# @usepico/conversation-ui

Shows one session's conversation in the desktop window: the user's messages and the replies, with the work between them folded into one row, above the message field of `pico/composer-ui`.

Owns: the Features `pico/conversation-ui/conversation`, `pico/conversation-ui/row-list` and `pico/conversation-ui/<type>/row-view` for the row types it draws, the rows hook `pico/conversation-ui/rows`, the term row, and the row types under `pico/conversation-ui/`.

Rules for other plugins:

- A UI plugin draws the rows of its own types with a RowView it provides.
- To change how a row looks, replace that type's RowView; to add, drop or merge rows, add a rows hook handler; to change the message field, replace `Composer` of `pico/composer-ui`; replace the whole Conversation only when none of these does the job.
- A daemon plugin whose UI plugin hooks into conversations requires `ConversationUiApi`.
