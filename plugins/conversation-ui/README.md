# @usepico/conversation-ui

Shows a session in the desktop window: your messages and the replies, above the message field.

![A message, the folded row of the work in between, and the reply](docs/conversation.png)

## How it behaves

- The work between your message and the reply folds into one row that opens on a click. A notice in between starts a new row. A switch of the model is one line.
- A session whose run waits for your message after a restricted start ends with "Paused. Send a message to go on." and a Stop button. Its open steps row reads "Worked for" and the time of its last entry.
- "Jump to latest" brings the view back to the end, and so does sending a message.
- `Mod+L` shows the first session tab of the current Space and focuses its message field, or the answer of an open question card. With no session tab it opens nothing: [Where the focus goes](docs/extend-the-conversation.md#where-the-focus-goes).
- A new chat is a page with a draft. Its menu offers No workspace, the existing workspaces and New workspace…, also when pico has no workspace yet. A first send with none chosen asks for one.
- An archived session shows "Archived. Sending a message unarchives it." above the field. See [Archived sessions](docs/archived-sessions.md).
- A link to a session, which it claims through `pico/ui/links`, opens its conversation. Once the end of the conversation is in view, the entries you have seen are reported to `pico/unread/read`.

## Watch out

- To open a conversation at one message, use `conversationAt`: [Open a conversation at a message](docs/open-at-a-message.md).
- To add rows, tool views, footer items or side strips, or to change how a row looks, read [Extend the conversation](docs/extend-the-conversation.md). A daemon plugin whose UI plugin does that requires `ConversationUiApi`.
- Replacing the list of rows takes over the row attributes and footers, and replacing the whole conversation also takes over scrolling and unread reports: [Replace the conversation](docs/replace-the-conversation.md).
