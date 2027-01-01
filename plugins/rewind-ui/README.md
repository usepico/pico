# @usepico/rewind-ui

Lets you edit an earlier message of yours and send it again, so the conversation goes on from there.

![The bar above the message field while the second message is edited, with it and what follows dimmed](docs/editing.png)

1. The bar above the message field says you are editing. The message and everything after it stay in view, dimmed.
2. The field holds the message's text, mentions and images.

Press Send, and the conversation goes on after the entry before that message, and your new text goes in its place. Cancel writes nothing and brings back what the field held before.

## How it behaves

- Edit shows under each of your messages on hover or keyboard focus, and always on a touch screen. "Edit last message" in Mod+K edits the newest one.
- Pressing Edit writes nothing to the session. Send stops a run that is still open, calls `pico/rewind/to`, then sends the new message.
- The taken-back messages and the rewind entry leave the conversation, and stay in the session as another version. A job report that `pico/rewind` keeps stays.
- A job that started in the part being taken back is named in the bar with a Stop. Jobs never stop by themselves.
- Closing the window while you edit keeps the edit. Retry after a failed send takes the message back only once.
- [`pico/rewind-ui/take-back`](src/api.ts) ends an open run only when the place is right and no rewind with its id exists, so a repeated call never ends the run of the new message.

## Watch out

- Files the model changed after that message stay changed.
- rewind-ui is off while [`pico/rewind`](../rewind/README.md), [`composer-ui`](../composer-ui/README.md) or [`conversation-ui`](../conversation-ui/README.md) is off. Without it the message field never sends an edit.
