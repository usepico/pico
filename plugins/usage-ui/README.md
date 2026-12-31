# @usepico/usage-ui

Adds a Usage button to the footer under the last text of each run that opens a panel with the estimated cost of everything since the user's last message, and the tokens, speed and requests behind it.

Owns: the footer item `pico/usage-ui/usage` that it adds to `pico/conversation-ui`'s footer hook just before the time, and the action `pico/usage-ui/usage`, which answers the numbers when the panel opens.

Rules for other plugins:

- The numbers are the ones pico stored with each reply and are never priced again. The cost is a list-price estimate or the charge the provider reported, and nothing tells them apart, so the panel calls it an estimate. A sum with a reply that has no stored cost shows no amount.
- The sum runs from the last message a person sent, not a notice, up to and including the reply the button is under, tool-only replies too. The speed is the output over the time the replies took, which includes the wait for the first token, so it is approximate. Child sessions, compaction summaries and titles are not in it.
- A plugin that wants the button gone or elsewhere in the footer changes the footer hook; turning this plugin off removes the button and nothing else.
