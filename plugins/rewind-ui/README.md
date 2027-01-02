# @usepico/rewind-ui

Lets you edit an earlier message of yours where it stands, and turn between its versions with `‹ 1/2 ›`.

Press Edit under "Add a nightly backup": the bubble becomes a field with its text, what follows goes away, and the pager shows `‹ 2/2 ›`. Send writes the rewind and sends. `‹` brings version 1 back, in this window only.

![A message in edit, with Discard, Send and the pager under it](docs/editing.png)

## How it behaves

- Edit shows under each of your messages on hover or keyboard focus, and always on a touch screen. "Edit last message" in Mod+K edits the newest one. Edit and the arrows write nothing.
- Send in the edit stops a run that is still open, calls [`pico/rewind-ui/take-back`](src/api.ts), then sends the new message. A failed send stays under its message with Retry and Discard.
- Each edit has its own draft. The field at the bottom is not touched and folds to a bar while an edit is open.
- The arrows change only what this window shows. A run goes on in the version that is the conversation, and the arrow toward it carries a running mark.
- Send from the bottom field while an older version shows goes on from that version, and the field says "Continues version 1" first.
- The version you turned to is not stored: a reopened window shows the conversation, with a mark on the arrow toward an unsent edit.

## Watch out

- Files the model changed after that message stay changed.
- The first entry of a session cannot be edited: nothing comes before it to go on from.
- rewind-ui is off while [`pico/rewind`](../rewind/README.md), [`composer-ui`](../composer-ui/README.md) or [`conversation-ui`](../conversation-ui/README.md) is off. Without it the message field never sends an edit.
