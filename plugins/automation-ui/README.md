# @usepico/automation-ui

Shows the automations pico has and the executions that are running, live, in the desktop window and on the phone. You start and stop executions there.

![The Automations sidebar beside the page of an automation with two running executions](docs/list.png)

## How it behaves

- The Automations sidebar lists automations by plugin. A row shows the running executions that no other execution started, when the automation is due next, and a hint when its latest ended execution failed.
- An automation's page shows its description, its schedule with a switch when it has one, and its executions. An execution's page shows its steps and log, and while it runs a Stop button that asks you to press twice.
- An execution goes by its label, else by its start time, else by its automation.
- The Start form has a field for each payload property (a value the execution starts with) that is a string, number, integer, boolean or enum, and a JSON field otherwise.
- The form sends nothing while a required field is empty or a number or JSON value is malformed. `pico/automation` decides the rest, and its answer shows at the field, or on the form.
- `Mod+N` (Ctrl, or ⌘ on a Mac), in the Automations sidebar, starts the automation of the first automation or execution page open in this Space, with an empty payload, or opens its page when it refuses.
- The search box has an Automations group that opens an automation's page. Typing `@` in the message field lists automations to mention, and a click on a mention opens the page.

## Watch out

- While pico is not connected, the pages keep what they last showed, and Start, Stop and the schedule switch do nothing.
- It needs `pico/automation`. What each part asks pico is in [What it asks pico](docs/what-it-asks-pico.md).
