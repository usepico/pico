# What it asks pico

pico keeps no subscription for this plugin while none of its parts is on screen: no page, no sidebar, no open search box and no `@` list.

## The list, the search box and `@`

The Automations sidebar, the Automations group of the search box and the `@` list each subscribe to `pico/automation/overview` while they are on screen, with no page open. The `@` list subscribes as soon as it opens. The search box waits until something is typed. The sidebar follows each automation's schedule, its switch and what each running execution does.

## The pages

- Each open page has its own queries. An automation's page uses `watch` for its automation. An execution's page uses `follow` and `tail` for its execution.
- Each page also asks for `automations` once on a connection.
- Each page calls `get` twice a second to tell that pico is gone.
- The schedule of an automation and its switch come from `overview`, and the switch is turned with `pico/automation/set-crons`.
