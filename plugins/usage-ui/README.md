# @usepico/usage-ui

Adds a Usage button under the last text of each run. It opens a panel with the estimated cost of the replies from your last message to that text, with the tokens, speed and requests.

![The Usage panel that the button opens: the model, the estimated cost, input with its cached share, output with its speed, and the number of requests](docs/panel.png)

The button is the bar-chart icon in the row of buttons under the last text of a run.

## How it behaves

- The sum starts at the last message a person sent, not a notice, and ends with the reply the button is under. Replies before it that only call tools count.
- Child sessions, compaction summaries and titles are not in it.
- The numbers are the ones pico stored with each reply, and are never priced again.
- The speed is output tokens over the time the replies took, without the tool time between them. It includes the wait for the first token, so the panel writes it with `~`.

## Watch out

- The cost is a list-price estimate or the charge the provider reported, and nothing tells them apart. The panel calls it an estimate.
- A sum with a reply that has no stored cost shows no amount.
- To hide the button or move it in the footer, change the hook `footer` of [`conversation-ui`](../conversation-ui/README.md). Turning this plugin off removes the button and nothing else.
