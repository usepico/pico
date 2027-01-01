# @usepico/conversation-ui

Shows a session in the desktop window: your messages and the replies, above the message field.

![A message, the folded row of the work in between, and the reply](docs/conversation.png)

## How it behaves

- The work between your message and the reply folds into one row that opens on a click. A switch of the model is one line.
- "Jump to latest" brings the view back to the end, and so does sending a message.
- `Mod+L` focuses the message field of the first session tab of the current Space, or the answer of an open question card. With no session tab it says "Open a session to write in it."
- A new chat is a page with a draft. Its menu offers No workspace and New workspace…, also when pico has no workspace yet. A first send with none chosen asks for one.
- An archived session shows "Archived. Sending a message unarchives it." above the field. See [Archived sessions](docs/archived-sessions.md).
- A link to a session opens its conversation. The entries you have seen are reported to `pico/unread/read`.

## Watch out

- To open a conversation at one message, use `conversationAt`: [Open a conversation at a message](docs/open-at-a-message.md).
- To add rows, tool views, footer items or side strips, or to change how a row looks, read [Extend the conversation](docs/extend-the-conversation.md). A daemon plugin whose UI plugin does that requires `ConversationUiApi`.
- Replacing the list of rows or the whole conversation takes over scrolling, footers and unread reports: [Replace the conversation](docs/replace-the-conversation.md).
