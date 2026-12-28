# @usepico/automation

Runs the workflows other plugins register, on request or by the crons their plugins give, lets each execution go on after a crash or a restart of pico, and keeps its steps, result and log until some days after its end.

Owns: the terms automation, execution, step, slot and group, the label of an execution, the `define` hook, the list of automations with their crons, the switch of those crons and their next due time, and what runs now, the list of executions, and the page of one execution with its children, its slot holders and its log, all of which it tells a window live, and two settings: `pico/automation/groups`, how many slots each group has, such as `{ "ci-tests": 2 }`, where a group it leaves out has one, and `pico/automation/retentionDays`, after how many days an execution that ended is deleted, 90 by default. Both count while pico runs: a new group size reaches the executions that wait, and a new number of days counts at the next daily clean.

Rules for other plugins:

- Require `AutomationApi` and register in setup with `Automation.define(workflow, run, { description, crons, cronsOn, label })` from `@usepico/automation/api`. The workflow and its body are Effect's own: `Workflow.make("<your plugin>/<name>", ...)`, `Activity`, `DurableClock` and `Workflow.withCompensation`.
- `crons` is a function that returns an Effect of the current crons, and `cronsOn` is the default of the switch for them, true when left out. pico/automation calls the function again at each wake, so take the schedule from a setting, a file or a database, and it follows without a restart. The function decides when, the switch decides whether; `pico/automation/set-crons` saves the user's choice for the switch, which wins over `cronsOn`.
- Wrap work that must not run in many executions at once in `Automation.slot(name, { group, priority }, work)`.
- A body that needs another automation's result calls that workflow's `execute(payload)`, which answers the execution its idempotency key already has. Anything outside a body calls `pico/automation/start`, which runs the automation again for each new id.
- An id you hold may outlive its execution: read a missing execution as one whose end is no longer known. Old executions are deleted only while some plugin that is on registers an automation; until then they stay.
- A window reads the pages of automations through the streams, not by calling `list`, `get` or `log` again and again. Each stream stays open after what it shows has ended; the reader closes it.
