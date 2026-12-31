# @usepico/automation

Runs automations that plugins write, on a schedule or on request. After a crash or a restart, an unfinished automation carries on.

A plugin that counts the orders of a day, every night at 03:00:

```ts
const Report = Workflow.make("acme/shop/report", {
  payload: { day: Schema.String },
  idempotencyKey: ({ day }) => day,
  success: Schema.String,
});
const countOrders = Activity.make({
  name: "count orders",
  success: Schema.Int,
  execute: Effect.succeed(12),
});

Automation.define(Report, ({ day }) => Effect.map(countOrders, (n) => `${day}: ${n} orders`), {
  description: "Counts the orders of a day.",
  crons: () =>
    Effect.succeed([
      { expression: "0 3 * * *", payload: (at) => ({ day: at.toISOString().slice(0, 10) }) },
    ]),
});
```

One execution, as `pico/automation/get` answers it (cut):

```
status: "succeeded"
result: "2026-03-14: 12 orders"
steps:  [{ name: "count orders", attempt: 1, status: "succeeded", result: 12 }]
```

## How it behaves

- After a restart the body starts from the top. A finished step answers its saved result and does not run again.
- The user can switch the schedule of each automation off. A start by hand still works.
- Work that must not run in many executions at once goes in `Automation.slot`.
- [automation-ui](../automation-ui/README.md) shows the automations and their executions.
- More for plugin authors: [using pico/automation](docs/using.md).

## Watch out

- Do every effect inside an `Activity`. Code outside one runs again after a restart.
- An `Activity` cut by a crash runs again from its start.
- Old executions stay until something calls `pico/automation/prune`, as [pico/retention](../retention/README.md) does.
