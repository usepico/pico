# @usepico/usage-ui

Adds a Usage button to the footer under each assistant text that opens a panel with the reply's tokens and estimated cost, beside the sum since the user's last message.

Owns: the footer item `pico/usage-ui/usage` that it adds to `pico/conversation-ui`'s footer hook, and the action `pico/usage-ui/usage`, which answers the numbers when the panel opens.

Rules for other plugins:

- The numbers are the ones pico stored with each reply and are never priced again. The cost is a list-price estimate or the charge the provider reported, and nothing tells them apart, so the panel calls it an estimate. A reply or a sum without a stored cost shows no amount.
- The sum runs from the last message a person sent, not a notice, up to and including the reply, tool-only replies too. Child sessions, compaction summaries and titles are not in it.
- A plugin that wants the button gone or elsewhere in the footer changes the footer hook; turning this plugin off removes the button and nothing else.
