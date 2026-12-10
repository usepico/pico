const startedTest = "packages/kernel/src/started.test.ts";
const hookOrderTest = "packages/kernel/src/hook-order.test.ts";
const setupTest = "packages/kernel/src/setup.test.ts";

const order = "runs once after every setup returned, its handlers by plugin name";
const skipped = "skips a handler that fails, throws, or runs past its timeout";
const stopped =
  "turns off after every setup every plugin whose handlers order each other in a cycle on any hook";
const wildcard = "turns off the plugins whose own constraint before";
const named = "turns off only the plugins whose own constraints form a cycle";
const misuse = "is a defect when a plugin registers a handler outside its setup";
const services = "gets the settings and the data directory the host handed over";
const failed = "that fails turns its plugin off and closes its scope at once";
const lingering = "goes on past a handler that ignores interruption once its timeout ends";
const interrupted = "stops the running handler and runs no later one when the boot is interrupted";
const interruptedAtStart = "stops a handler that interrupts the boot as the handler starts";

export default [
  {
    id: "kernel: the started hook never runs",
    file: "packages/kernel/src/boot.ts",
    find: "    yield* runHook(\n      {\n        lingering,\n        under: undefined,\n        check: () => Effect.void,\n        onFailure: KernelApi.hooks.started.onFailure,\n      },\n      registry.handlers(KernelApi.hooks.started.name),\n      undefined,\n    );\n",
    replace: "",
    catcher: { test: startedTest, title: order },
  },
  {
    id: "kernel: hook handlers keep no order",
    file: "packages/kernel/src/hook-registry.ts",
    find: "        if (conflicts.length === 0) ordered = next;\n",
    replace: "",
    catcher: { test: startedTest, title: order },
  },
  {
    id: 'kernel: before: "*" handlers run last',
    file: "packages/kernel/src/hook-order.ts",
    find: '  before === "*" ? 0 : after === "*" ? 2 : 1;',
    replace: '  before === "*" ? 2 : after === "*" ? 0 : 1;',
    catcher: { test: startedTest, title: order },
  },
  {
    id: "kernel: hook handlers run by plugin name in reverse",
    file: "packages/kernel/src/hook-order.ts",
    find: "          ? a.owner < b.owner\n",
    replace: "          ? a.owner > b.owner\n",
    catcher: { test: startedTest, title: order },
  },
  {
    id: "kernel: a handler's before is ignored",
    file: "packages/kernel/src/hook-order.ts",
    find: "          ...(listed(first.handler.options.before, then.owner) ? [first.owner] : []),\n",
    replace: "",
    catcher: { test: hookOrderTest, title: stopped },
  },
  {
    id: "kernel: a handler's after is ignored",
    file: "packages/kernel/src/hook-order.ts",
    find: "          ...(listed(then.handler.options.after, first.owner) ? [then.owner] : []),\n",
    replace: "",
    catcher: { test: startedTest, title: order },
  },
  {
    id: "kernel: one plugin's handlers may run against their registration order",
    file: "packages/kernel/src/hook-order.ts",
    find: "(named(first, then) || (first.owner === then.owner && first.index < then.index))",
    replace: "named(first, then)",
    catcher: { test: hookOrderTest, title: stopped },
  },
  {
    id: 'kernel: before: "*" with after: "*" is no conflict',
    file: "packages/kernel/src/hook-order.ts",
    find: '    if (node.handler.options.before === "*" && node.handler.options.after === "*")',
    replace: "    if (false)",
    catcher: { test: hookOrderTest, title: wildcard },
  },
  {
    id: "kernel: a named order against a group is no conflict",
    file: "packages/kernel/src/hook-order.ts",
    find: "named(node, then) && node.group > then.group",
    replace: "named(node, then) && false",
    catcher: { test: hookOrderTest, title: wildcard },
  },
  {
    id: "kernel: only one plugin of a hook-order conflict is turned off",
    file: "packages/kernel/src/hook-order.ts",
    find: "    for (const plugin of new Set(against))\n",
    replace: "    for (const plugin of [...new Set(against)].slice(0, 1))\n",
    catcher: { test: hookOrderTest, title: stopped },
  },
  {
    id: "kernel: hook-order cycles are turned off one at a time",
    file: "packages/kernel/src/hook-order.ts",
    find: "  for (const cycle of cycles)\n",
    replace: "  for (const cycle of cycles.slice(0, 1))\n",
    catcher: { test: hookOrderTest, title: stopped },
  },
  {
    id: "kernel: a handler reports only its first order that a group contradicts",
    file: "packages/kernel/src/hook-order.ts",
    find: '    for (const then of nodes)\n      if (named(node, then) && node.group > then.group)\n        conflict("wildcard", [node.owner, then.owner], declarers(node, then));',
    replace:
      '    const against = nodes.find((then) => named(node, then) && node.group > then.group);\n    if (against !== undefined)\n      conflict("wildcard", [node.owner, against.owner], declarers(node, against));',
    catcher: { test: hookOrderTest, title: wildcard },
  },
  {
    id: "kernel: registration order counts against its plugin in a hook-order cycle",
    file: "packages/kernel/src/hook-order.ts",
    find: "      cycle.flatMap((first) => cycle.flatMap((then) => declarers(first, then))),",
    replace:
      "      cycle.flatMap((first) =>\n        cycle.flatMap((then) =>\n          first.owner === then.owner && first.index < then.index ? [first.owner] : declarers(first, then),\n        ),\n      ),",
    catcher: { test: hookOrderTest, title: named },
  },
  {
    id: "kernel: a plugin only named in a hook-order cycle is turned off",
    file: "packages/kernel/src/hook-order.ts",
    find: "      cycle.flatMap((first) => cycle.flatMap((then) => declarers(first, then))),",
    replace: "      cycle.map((node) => node.owner),",
    catcher: { test: hookOrderTest, title: named },
  },
  {
    id: "kernel: a plugin only named in an order a group contradicts is turned off",
    file: "packages/kernel/src/hook-order.ts",
    find: '        conflict("wildcard", [node.owner, then.owner], declarers(node, then));',
    replace: '        conflict("wildcard", [node.owner, then.owner], [node.owner, then.owner]);',
    catcher: { test: hookOrderTest, title: wildcard },
  },
  {
    id: "kernel: a constraint both handlers set counts against only one of them",
    file: "packages/kernel/src/hook-order.ts",
    find: "          ...(listed(then.handler.options.after, first.owner) ? [then.owner] : []),\n",
    replace:
      "          ...(listed(then.handler.options.after, first.owner) &&\n          !listed(first.handler.options.before, then.owner)\n            ? [then.owner]\n            : []),\n",
    catcher: { test: hookOrderTest, title: wildcard },
  },
  {
    id: "kernel: the handlers of a plugin that is off take part in the order",
    file: "packages/kernel/src/hook-registry.ts",
    find: "        const kept = registered.filter(({ owner }) => on(owner));",
    replace: "        const kept = registered;",
    catcher: { test: setupTest, title: failed },
  },
  {
    id: "kernel: a handler's options are dropped",
    file: "packages/kernel/src/hooks.ts",
    find: "          options: options ?? {},",
    replace: "          options: {},",
    catcher: { test: startedTest, title: order },
  },
  {
    id: "kernel: a hook handler has 11 seconds by default",
    file: "packages/kernel/src/hook-timeout.ts",
    find: "Duration.seconds(10)",
    replace: "Duration.seconds(11)",
    catcher: { test: startedTest, title: skipped },
  },
  {
    id: "kernel: a hook handler's own timeout is ignored",
    file: "packages/kernel/src/run-hook.ts",
    find: "registration.options.timeout ?? hookTimeout",
    replace: "hookTimeout",
    catcher: { test: startedTest, title: skipped },
  },
  {
    id: "kernel: a failing hook handler fails the boot",
    file: "packages/kernel/src/run-hook.ts",
    find: '      if (Exit.isFailure(exit)) return { _tag: "Failed", cause: exit.cause } as const;',
    replace: "      if (Exit.isFailure(exit)) return yield* Effect.failCause(exit.cause);",
    catcher: { test: startedTest, title: skipped },
  },
  {
    id: "kernel: boot waits for a started handler past its timeout to end",
    file: "packages/kernel/src/run-hook.ts",
    find: '        fiber.interruptUnsafe();\n        return { _tag: "TimedOut"',
    replace: '        yield* Fiber.interrupt(fiber);\n        return { _tag: "TimedOut"',
    catcher: { test: startedTest, title: lingering },
  },
  {
    id: "kernel: a started handler past its timeout is not interrupted",
    file: "packages/kernel/src/run-hook.ts",
    find: '        fiber.interruptUnsafe();\n        return { _tag: "TimedOut"',
    replace: '        return { _tag: "TimedOut"',
    catcher: { test: startedTest, title: skipped },
  },
  {
    id: "kernel: shutdown does not wait for a started handler past its timeout",
    file: "packages/kernel/src/run-hook.ts",
    find: "      const fiber = yield* FiberSet.run(\n        lingering,\n",
    replace: "      const fiber = yield* Effect.forkDetach(\n",
    catcher: { test: startedTest, title: lingering },
  },
  {
    id: "kernel: an interrupted boot leaves the running started handler running",
    file: "packages/kernel/src/run-hook.ts",
    find: "        Effect.onInterrupt(() => Effect.sync(() => fiber.interruptUnsafe())),\n",
    replace: "",
    catcher: { test: startedTest, title: interrupted },
  },
  {
    id: "kernel: a boot interrupted as a started handler starts leaves it running",
    file: "packages/kernel/src/run-hook.ts",
    find: "  Effect.uninterruptibleMask((restore) =>",
    replace: "  Effect.interruptibleMask((restore) =>",
    catcher: { test: startedTest, title: interruptedAtStart },
  },
  {
    id: "kernel: a hook handler runs with the kernel's services",
    file: "packages/kernel/src/run-hook.ts",
    find: "          withOwnServices(registration.services(under)),\n",
    replace: "          Effect.provide(registration.services(under)),\n",
    catcher: { test: setupTest, title: services },
  },
  {
    id: "kernel: Hooks.on works after setup",
    file: "packages/kernel/src/hook-registry.ts",
    find: "        if (!open.has(registration.owner))",
    replace: "        if (false)",
    catcher: { test: startedTest, title: misuse },
  },
  {
    id: "kernel: a setup cannot register hook handlers",
    file: "packages/kernel/src/boot.ts",
    find: "      yield* registry.open(plugin.name);\n",
    replace: "",
    catcher: { test: startedTest, title: order },
  },
  {
    id: "kernel: registration stays open after setup",
    file: "packages/kernel/src/boot.ts",
    find: "            registry.close(plugin.name),",
    replace: "            Effect.void,",
    catcher: { test: startedTest, title: misuse },
  },
  {
    id: "kernel: Hooks.run on a pico/kernel hook reads as another plugin's hook",
    file: "packages/kernel/src/hooks.ts",
    find: "    hook.plugin === KernelApi.name\n",
    replace: "    false\n",
    catcher: { test: startedTest, title: misuse },
  },
  {
    id: "kernel: a failing pico/kernel/started handler fails the boot [the kernel API says fail]",
    file: "packages/kernel-api/src/kernel.ts",
    find: '      value: Schema.Void,\n      onFailure: "skip",',
    replace: '      value: Schema.Void,\n      onFailure: "fail",',
    catcher: { test: startedTest, title: skipped },
  },
];
