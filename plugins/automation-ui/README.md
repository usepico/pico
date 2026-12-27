# @usepico/automation-ui

Shows in the desktop window and on the phone the automations pico has, what each one did, and what one execution does, live, and starts and stops executions.

Owns: the Features `pico/automation-ui/automations`, a sidebar and a tab that lists the automations by plugin, `pico/automation-ui/automation` with props `{ automation }` and an optional `handover` that only its own Start again sets, and `pico/automation-ui/execution` with props `{ execution }`.

Rules for other plugins:

- It needs `pico/automation`. The list subscribes to `overview` only; the pages of an automation and of an execution also use `watch`, `follow`, `tail`, `automations` once on each connection, and `get` twice a second to tell that pico is gone. While no page of it is open, pico has no subscription of it.
- An automation's description, crons and `label` are the text of its page and of its executions in the list. An execution without a label is named by its time.
- The start form has a field for each property of the payload's JSON Schema that is a string, number, integer, boolean or enum of strings or numbers, and a field that takes JSON for any other property. `pico/automation` alone decides whether a payload is right, and its answer appears at the field its path names.
- While pico is not connected, the pages keep what they last showed and Start and Stop do nothing.
