# What it asks pico

pico keeps no subscription for this plugin while none of its pages is open.

## The list

The Automations sidebar subscribes to `pico/automation/overview` only. It follows each automation's schedule, its switch and what each running execution does.

## The pages

- An automation's page and an execution's page also use `watch`, `follow`, `tail` and `automations`, each once on a connection.
- They call `get` twice a second to tell that pico is gone.
- The schedule of an automation and its switch come from `overview`, and the switch is turned with `pico/automation/set-crons`.
