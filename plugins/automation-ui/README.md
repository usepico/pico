# @usepico/automation-ui

Shows the automations pico has, what each one did and what a running execution does, live, in the desktop window and on the phone. You start and stop executions there.

![The Automations sidebar: an automation with two running executions and how long each has run](docs/list.png)

## How it behaves

- The Automations sidebar lists automations by plugin, each with its recent executions. An automation's page shows its description, its schedule with a switch, and its executions.
- An execution's page shows its steps and log, and a Stop button that asks you to press twice.
- An execution is named by its label, and without one by its automation and its time.
- The Start form has a field for each payload property that is a string, number, integer, boolean or enum, and a JSON field otherwise. Only `pico/automation` decides whether a payload is right, and its answer shows at the field.
- `Mod+N` in the Automations sidebar starts the automation of the first open automation or execution page, with an empty payload. An automation that refuses an empty payload gets its page opened instead.
- The search box has an Automations group that opens an automation's page. Typing `@` in the message field lists automations to mention, and a click on a mention opens the page.

## Watch out

- While pico is not connected, the pages keep what they last showed, and Start, Stop and the schedule switch do nothing.
- It needs `pico/automation`. What each page asks pico is in [What it asks pico](docs/what-it-asks-pico.md).
