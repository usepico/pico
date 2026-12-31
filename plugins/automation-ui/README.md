# @usepico/automation-ui

Shows in the desktop window and on the phone the automations pico has, what each one did, and what one execution does, live, and starts and stops executions.

Owns: the claim of automation mentions through `pico/ui/links`, which opens the automation's page; the group Automations of the list that typing @ opens, with every automation, or those the words typed find, shown by short name beside its plugin, the search box group `pico/automation-ui/automations`, which is in the search box and in the New tab box, answers only a query and opens the page of the automation found where it is shown already, and the Features `pico/automation-ui/automations`, a sidebar and a tab that lists the automations by plugin, `pico/automation-ui/automation` with props `{ automation }` and an optional `handover` that only its own Start again sets, and `pico/automation-ui/execution` with props `{ execution }`, and the preset `pico/automation-ui/automations`, the Automations sidebar with an empty Panel.

Rules for other plugins:

- It needs `pico/automation`. The list subscribes to `overview` only; the pages of an automation and of an execution also use `watch`, `follow`, `tail`, `automations` once on each connection, and `get` twice a second to tell that pico is gone. While no page of it is open, pico has no subscription of it.
- An automation's description, crons and `label` are the text of its page and of its executions in the list. The page takes its crons and their switch from `overview`, which follows them, and turns the switch with `pico/automation/set-crons`. An execution without a label is named by its time.
- The start form has a field for each property of the payload's JSON Schema that is a string, number, integer, boolean or enum of strings or numbers, and a field that takes JSON for any other property. `pico/automation` alone decides whether a payload is right, and its answer appears at the field its path names.
- While pico is not connected, the pages keep what they last showed and Start, Stop and the switch for the crons do nothing.
- It offers the command `pico/automation-ui/start`, which `pico/keys-ui` binds to `Mod+N` while the Automations sidebar is chosen. It starts the automation of the first tab of the current Space that is a page of an automation or of an execution, with an empty payload, and opens the execution where Start opens it. An automation whose form has a field that needs a value gets its page opened instead.
