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
  execute: Effect.succeed(12), // your work goes here
});

export default Plugin.define(Plugin.api("acme/shop", {}), {
  requires: [AutomationApi],
  setup: () =>
    Automation.define(Report, ({ day }) => Effect.map(countOrders, (n) => `${day}: ${n} orders`), {
      description: "Counts the orders of a day.",
      crons: () =>
        Effect.succeed([
          { expression: "0 3 * * *", payload: (at) => ({ day: at.toISOString().slice(0, 10) }) },
        ]),
    }),
});
```

One execution, as `pico/automation/get` answers it (cut):

```
status: "succeeded"
result: "2026-03-14: 12 orders"
steps:  [{ name: "count orders", attempt: 1, status: "succeeded", result: 12 }]
```

## How it behaves

- The function you give `Automation.define` is the body. After a restart it starts from the top. A finished step, which is an `Activity`, answers its saved result and does not run again.
- Work that must not run in many executions at once goes in `Automation.slot`. Executions wait their turn.
- In [automation-ui](../automation-ui/README.md) the user sees executions, switches a schedule off and starts one by hand. A start by hand works with the schedule off.
- More for plugin authors: [using pico/automation](docs/using.md).

## Watch out

- Whatever changes something outside, such as writing a file or calling an action, goes inside an `Activity`. Code outside one runs again after a restart.
- An `Activity` cut by a crash runs again from its start.
- Old executions stay until something calls `pico/automation/prune`, as [pico/retention](../retention/README.md) does.
