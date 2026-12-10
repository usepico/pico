const chainTest = "packages/kernel/src/call-registry.test.ts";
const runCallTest = "packages/kernel/src/run-call.test.ts";
const subscriptionTest = "packages/kernel/src/subscription.test.ts";

const ids = "gives a call the caller's id, or else a root the kernel's next one";
const reserved = "holds a caller's id from the moment it admits the call";
const reused = "concludes invalid a call under an ended call whose id a later call took";
const depth = "runs a chain 16 calls deep, and concludes the 17th call invalid";
const under = "joins a call made with under from another fiber";
const otherPlugin = "concludes invalid a call under another plugin's call";
const copied = "concludes invalid a call under a copy of a running call's Call";
const children = "ends as interrupted every child of a call that returns";
const shutdown = "interrupts every call whose handler has not ended before it closes plugin scopes";
const stubborn = "gives a handler that ignores the interruption 1 second";
const waits = "ends only once the handler has ended";
const shutdownEndsStream = "ends its handler's stream at shutdown before plugin scopes close";
const parentEndsDecode =
  "ends as interrupted a child whose input still decodes when its parent ends";

export default [
  {
    id: "kernel: an interrupted caller does not wait for the handler to end",
    file: "packages/kernel/src/call-registry.ts",
    find: "              return Effect.andThen(Fiber.interrupt(fiber), Fiber.await(fiber));",
    replace:
      "              return Effect.andThen(Effect.sync(() => fiber.interruptUnsafe()), Effect.succeed(Exit.interrupt()));",
    also: [
      {
        file: "packages/kernel/src/call-registry.ts",
        find: 'import type * as Exit from "effect/Exit";',
        replace: 'import * as Exit from "effect/Exit";',
      },
    ],
    catcher: { test: runCallTest, title: waits },
  },
  {
    id: "kernel: a call 17 deep runs",
    file: "packages/kernel/src/call-registry.ts",
    find: "        if (chain.length + 1 > depthLimit)",
    replace: "        if (chain.length > depthLimit)",
    catcher: { test: chainTest, title: depth },
  },
  {
    id: "kernel: a call 16 deep is invalid",
    file: "packages/kernel/src/call-registry.ts",
    find: "        if (chain.length + 1 > depthLimit)",
    replace: "        if (chain.length + 1 >= depthLimit)",
    catcher: { test: chainTest, title: depth },
  },
  {
    id: "kernel: a child's chain leaves out its parent's chain",
    file: "packages/kernel/src/call-registry.ts",
    find: "                ...parent.call.chain,\n",
    replace: "",
    catcher: { test: chainTest, title: depth },
  },
  {
    id: "kernel: a child's id does not count",
    file: "packages/kernel/src/call-registry.ts",
    find: "${parent.call.id}/${++parent.born}",
    replace: "${parent.call.id}/${parent.born + 1}",
    catcher: { test: chainTest, title: ids },
  },
  {
    id: "kernel: a root ignores the caller's id",
    file: "packages/kernel/src/call-registry.ts",
    find: "          request.id ??\n          (parent === undefined\n",
    replace:
      "          (parent !== undefined && request.id !== undefined\n            ? request.id\n            : parent === undefined\n",
    catcher: { test: chainTest, title: ids },
  },
  {
    id: "kernel: a child ignores the caller's id",
    file: "packages/kernel/src/call-registry.ts",
    find: "          request.id ??\n          (parent === undefined\n",
    replace:
      "          (parent === undefined && request.id !== undefined\n            ? request.id\n            : parent === undefined\n",
    catcher: { test: chainTest, title: ids },
  },
  {
    id: "kernel: a call may take an id a running call holds",
    file: "packages/kernel/src/call-registry.ts",
    find: "        if (request.id !== undefined && live.has(request.id))",
    replace: "        if (false)",
    catcher: { test: chainTest, title: otherPlugin },
  },
  {
    id: "kernel: a caller's id is free until the handler starts",
    file: "packages/kernel/src/call-registry.ts",
    find: "        live.set(id, entry);\n",
    replace: "",
    also: [
      {
        file: "packages/kernel/src/call-registry.ts",
        find: "        entry.fiber = fiber;\n",
        replace: "        entry.fiber = fiber;\n        live.set(entry.call.id, entry);\n",
      },
    ],
    catcher: { test: chainTest, title: reserved },
  },
  {
    id: "kernel: a call under an ended call whose id a later call took joins the later call",
    file: "packages/kernel/src/call-registry.ts",
    find: "    if (parent?.call !== under)",
    replace: "    if (parent === undefined || parent.call.action !== under.action)",
    catcher: { test: chainTest, title: reused },
  },
  {
    id: "kernel: a child may take an id a running call holds",
    file: "packages/kernel/src/call-registry.ts",
    find: "        if (request.id !== undefined && live.has(request.id))",
    replace:
      "        if (request.id !== undefined && parent === undefined && live.has(request.id))",
    catcher: { test: chainTest, title: otherPlugin },
  },
  {
    id: "kernel: a call in admission is never told it was stopped",
    file: "packages/kernel/src/call-registry.ts",
    find: "    Deferred.doneUnsafe(entry.signal, Effect.succeed(entry.stopped));\n",
    replace: "",
    catcher: { test: chainTest, title: parentEndsDecode },
  },
  {
    id: "kernel: a call under a copy of a running call's Call is told that call has ended",
    file: "packages/kernel/src/call-registry.ts",
    find: "    if (!handed.has(under))",
    replace: "    if (false)",
    catcher: { test: chainTest, title: copied },
  },
  {
    id: "kernel: a call may run under another plugin's call",
    file: "packages/kernel/src/call-registry.ts",
    find: "    if (request.under !== undefined && parent.plugin !== by)",
    replace: "    if (false)",
    catcher: { test: chainTest, title: otherPlugin },
  },
  {
    id: "kernel: a call that ended stays in the registry",
    file: "packages/kernel/src/call-registry.ts",
    find: "    if (live.get(entry.call.id) === entry) live.delete(entry.call.id);\n",
    replace: "",
    catcher: { test: chainTest, title: under },
  },
  {
    id: "kernel: a parent's end leaves its children running",
    file: "packages/kernel/src/call-registry.ts",
    find: '    for (const child of entry.children) stopUnsafe(child, "parent");\n',
    replace: "",
    catcher: { test: chainTest, title: children },
  },
  {
    id: "kernel: a child is not attached to its parent",
    file: "packages/kernel/src/call-registry.ts",
    find: "        parent?.children.add(entry);\n",
    replace: "",
    catcher: { test: chainTest, title: children },
  },
  {
    id: "kernel: shutdown interrupts no call",
    file: "packages/kernel/src/call-registry.ts",
    find: '      for (const entry of live.values()) stopUnsafe(entry, "shutdown");\n',
    replace: "",
    catcher: { test: chainTest, title: shutdown },
  },
  {
    id: "kernel: shutdown waits 2 seconds for the calls it interrupted",
    file: "packages/kernel/src/call-registry.ts",
    find: "const shutdownWait = Duration.seconds(1);",
    replace: "const shutdownWait = Duration.seconds(2);",
    catcher: { test: chainTest, title: stubborn },
  },
  {
    id: "kernel: shutdown leaves subscriptions running",
    file: "packages/kernel/src/call-registry.ts",
    find: "      if (live.size === 0) return Effect.void;\n",
    replace: "      return Effect.void;\n",
    catcher: { test: subscriptionTest, title: shutdownEndsStream },
  },
];
