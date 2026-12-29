# @usepico/conversation-ui

Shows one session's conversation in the desktop window, or the page of a session that has only a draft, where the user chooses its workspace or makes one, which a first send from a draft without a workspace asks for: the user's messages and the replies, with the work between them folded into one row and each switch of the model as one line, above the message field of `pico/composer-ui`. It reports the entries the user has seen to `pico/unread/read`.

Owns: the Features `pico/conversation-ui/conversation`, `pico/conversation-ui/row-list`, `pico/conversation-ui/new-workspace` and `pico/conversation-ui/<type>/row-view` for the row types `user`, `notice`, `assistant`, `steps`, `thinking`, `tool-call`, `model-switch` and `run-end`, the rows hook `pico/conversation-ui/rows`, the terms row and outline, a session's entries without the thinking texts, tool inputs and tool results, and the row types under `pico/conversation-ui/`.

Rules for other plugins:

- A UI plugin draws the rows of its own types with a RowView it provides.
- `RowList` draws every list of rows, the conversation's and the one inside an opened steps row; a plugin that replaces it changes both, and pico's own list shows where the replacement fails.
- To change how a row looks, replace that type's RowView; to add, drop or merge rows, add a rows hook handler; to change the message field, replace `Composer` of `pico/composer-ui`; replace the whole Conversation only when none of these does the job.
- A UI plugin that offers a new workspace renders `NewWorkspace`, the one form for it, and drops it at its first event. By then the form has given the focus back, so `Layout.open` can move it on.
- It offers the command `pico/conversation-ui/focus-message`, which `pico/keys-ui` binds to `Mod+L` in every sidebar. It shows the first session tab of the current Space, the Panel in use first, and focuses its message field, or the place where a panel such as a question takes the answer, which that panel marks with `data-autofocus`; with no session tab it opens nothing and says so.
- Each assistant row's data carries `base`, the session's working directory, once pico lists the session. A RowView that replaces the assistant row hands the row's data to `Markdown` whole, so the links of a reply can open the paths they name.
- A daemon plugin whose UI plugin hooks into conversations requires `ConversationUiApi`.
- The device keeps the outline, and the window fetches the content of a steps row when the user opens it. A plugin that shows tool inputs or results before that writes an entry of its own from its daemon half, which reaches the rows hook whole. Only the owner's steps RowView asks for that content, as a row does not name its session, so a plugin that replaces this RowView shows the owner's inside its own through `UiPlugin.original`. One that replaces the whole Conversation has the session and calls `Entries.load` itself.
- A UI plugin that replaces the whole Conversation reports to `pico/unread/read` only the newest entry it holds, and only while the window is in front, nothing hides the conversation and its end is scrolled into view. Nothing is reported with `pico/unread` off.
