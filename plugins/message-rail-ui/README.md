# @usepico/message-rail-ui

Shows a column of ticks beside a conversation, one for each message you sent. Click a tick to jump to that message.

![A conversation of three messages, with the rail of three ticks at its right edge](docs/rail.png)

## How it behaves

- The pointer on the rail opens a list of your messages. A click on a tick or a row scrolls that message to just under the top of the view.
- The long tick is the last message of yours at or above the row you are reading, or your first message when none is.
- With fewer than two messages the rail shows nothing and takes no room.
- It stands on the right. Like every strip beside the text, it does not show on touch devices or in a Panel narrower than 480 px.

## Watch out

- Every message has a tick however old, since ticks come from the conversation's rows. A plugin that drops a user row from the `rows` hook drops its tick.
- A row another plugin changed keeps its tick and shows its changed text, or "No text" when the row's data no longer reads as a message.
- A plugin that moves the item to the left in the `sides` hook puts the rail there.
