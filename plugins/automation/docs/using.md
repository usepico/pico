# Using pico/automation from another plugin

## Terms

- **Automation**: a workflow a plugin registers. Its tag, `<plugin>/<name>` such as `acme/shop/report`, is its name.
- **Execution**: one run of an automation, with an id. A cron run has the id `<automation>@<due time>`.
- **Step**: one attempt of an `Activity` in an execution.
- **Slot** and **group**: `Automation.slot(name, { group }, work)` runs `work` while the execution holds one slot of the group.
- **Label**: the text people see instead of an execution's id, made from its payload.

## Register an automation

Require `AutomationApi` and call `Automation.define` in `setup`. Both come from `@usepico/automation/api`.

```ts
export default Plugin.define(Plugin.api("acme/shop", {}), {
  requires: [AutomationApi],
  setup: () => Automation.define(Report, body, { description: "Counts the orders of a day." }),
});
```

The workflow and its body are Effect's own: `Workflow.make("<your plugin>/<name>", …)`, `Activity`, `DurableClock`, and `withCompensation` on your workflow. The description of the `define` hook has the rules for bodies, crons, labels and slots.

## Start an automation

- A body that needs another automation's result calls that workflow's `execute(payload)`. A second `execute` with the same idempotency key answers the execution the first one made, until a `prune` deletes it. Then `execute` runs the automation again.
- Code outside a body calls `pico/automation/start` with a ULID you choose. A new id runs the automation again, also for the same payload. After a `prune`, an id no later than a pruned execution's may answer `Expired`.

## Read executions

- An id you hold may outlive its execution. `get` answers null and `wait` answers `NotFound` for a deleted one: treat that as an execution whose end is no longer known.
- Nothing deletes an execution on a timer. Whoever wants old ones gone calls `pico/automation/prune`, as `pico/retention` does.
- A window reads automations and executions through the streams `overview`, `watch`, `follow` and `tail`, not by calling `list`, `get` or `log` again and again. A stream stays open after what it shows has ended, and the reader closes it.

## Mentions and groups

- The mention type `pico/automation/automation` expands to the automation's name, also when no plugin registers it any more.
- The setting `pico/automation/groups` gives each slot group its number of slots, such as `{ "ci-tests": 2 }`. A group it leaves out has one.
