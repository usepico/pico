# Extend the conversation

Pick the smallest change that does the job:

- To change how a row looks, replace that type's `RowView`.
- To add, drop or merge rows, add a handler to the `rows` hook.
- To change the message field, replace `Composer` of `pico/composer-ui`.
- Replace the whole `Conversation` only when none of these does the job: [Replace the conversation](replace-the-conversation.md).

A daemon plugin whose UI plugin hooks into conversations requires `ConversationUiApi`.

## Rows

A UI plugin draws the rows of its own types with a `RowView` it provides. The user's row draws its text with `MessageText` of `pico/composer-ui`, which draws each mention as a chip.

Each assistant row's data carries `base`, the session's working directory, once pico lists the session. A `RowView` that replaces the assistant row hands the row's data to `Markdown` whole, so the links of a reply can open the paths they name.

## Tool calls

A UI plugin that draws a tool's calls adds `{ tool, type }` of its own type to the `tools` hook, keyed by the tool's name. It provides `ToolView(type)` for an opened call, `ToolLine(type)` for the line on the call's button, or both.

- A call through `tool_run` is drawn as the inner tool.
- `ToolView` is drawn when the call is open and its input has loaded. While the call runs its `result` is `null`; once it has finished, it is drawn after the result text has loaded.
- `ToolView` renders `ToolContent` with its own props for what it cannot draw. Those props carry `through` for a call through `tool_run`, so `ToolContent` draws the call as the model made it.
- `ToolLine` holds no controls. It replaces the name and description shown on the button, and pico keeps the button, its accessible name and description, and the chevron.

The `RowView` of `tool-call` draws these views. A plugin that replaces it renders `UiPlugin.original`, or draws the views itself, to keep them.

## Footer items and side strips

A UI plugin that adds an item to the footer, or under each message of the user with `under: "message"`, adds one of its own type to the `footer` hook and provides `FooterView` of that type. Any plugin can also drop, move or restyle the items there, the copy and time items included. The footer is not part of the assistant `RowView`, so a plugin that replaces that view keeps it.

A strip beside the text, such as a column of marks, is an item of the `sides` hook with a `SideView(type)` of its own. `at` changes with scrolling, so a view keeps what it draws from `rows` alone apart from what it does at each `at`.

## Where the focus goes

The command `pico/conversation-ui/focus-message`, which `Mod+L` runs, shows the first session tab of the current Space, the Panel in use first, and focuses its message field. With no session tab it opens nothing and says "Open a session to write in it." A panel that takes the answer, such as a question card, marks that element with `data-autofocus`, and the focus goes there instead.

## The new workspace form

A UI plugin that offers a new workspace renders `NewWorkspace`, the one form for it, and drops it at its first event. By then the form has given the focus back, so `Layout.open` can move it on.
