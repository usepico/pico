# @usepico/automation

Runs the workflows other plugins register, on request or on a cron, and lets each execution go on after a crash or a restart of pico.

Owns: the terms automation, execution and step, and the `define` hook.

Rules for other plugins:

- Require `AutomationApi` and register in setup with `Automation.define(workflow, run, { crons })` from `@usepico/automation/api`. The workflow and its body are Effect's own: `Workflow.make("<your plugin>/<name>", ...)`, `Activity`, `DurableClock` and `Workflow.withCompensation`.
- A body that needs another automation's result calls that workflow's `execute(payload)`, which answers the execution its idempotency key already has. Anything outside a body calls `pico/automation/start`, which runs the automation again for each new id.
