# @usepico/automation-tools

Lets the model list, start, read and interrupt the automations of [pico/automation](../automation/README.md). An execution it starts runs as a background [job](../jobs/README.md) of the model's session.

The model finds the tools with `tool_search` and calls them with `tool_run`:

```
tool_run {"name": "automation_list", "args": {}}
→ acme/shop/report: Counts the orders of a day.
   payload: {"type":"object","properties":{"day":{"type":"string"}},"required":["day"],"additionalProperties":true}

tool_run {"name": "automation_start", "args": {"automation": "acme/shop/report", "payload": {"day": "2026-03-14"}}}
→ Started acme/shop/report: execution … runs as the job with the same id. Its report arrives as a notice when it ends.

the notice, when the execution ends:
[from pico/jobs]
  "acme/shop/report" done (pico/automation-tools, job …)
  result: 2026-03-14: 12 orders
```

## How it behaves

- The tools are `automation_list`, `automation_start`, `automation_executions`, `automation_get` and `automation_interrupt`.
- Cancelling the job in [pico/jobs](../jobs/README.md) interrupts the execution.
- Deleting the session interrupts its executions and drops the starts this plugin keeps for it.
- An execution that pico's restart cut off goes on as a job of its session.

## Watch out

- Only `automation_start` makes a job. An execution started by a schedule, by another execution or with `pico/automation/start` reports to no session.
