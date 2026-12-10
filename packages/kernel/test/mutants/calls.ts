const kernelTest = "packages/kernel/src/kernel.test.ts";
const actionsTest = "packages/kernel/src/actions.test.ts";
const chainTest = "packages/kernel/src/call-registry.test.ts";
const runCallTest = "packages/kernel/src/run-call.test.ts";
const subscriptionTest = "packages/kernel/src/subscription.test.ts";
const setupTest = "packages/kernel/src/setup.test.ts";
const startedTest = "packages/kernel/src/started.test.ts";

const outcomes = "returns every outcome as a value";
const noKernel = "finds only the actions of plugins that are on";
const catalog = "lists every action of every plugin that is on, by name";
const reasons = "returns the decoded output, fails with the reason of a failure outcome";
const requires = "fails as a defect when the caller's requires";
const find = "returns None while the plugin is off";
const ids = "gives a call the caller's id, or else a root the kernel's next one";
const reserved = "holds a caller's id from the moment it admits the call";
const reused = "concludes invalid a call under an ended call whose id a later call took";
const encodeWait = "lets an interruption that comes while it encodes the input take effect";
const decodeWait =
  "lets an interruption that comes while it decodes the handler's output take effect";
const backpressure = "ends when the call it was made under ends while the subscriber has not taken";
const depth = "runs a chain 16 calls deep, and concludes the 17th call invalid";
const under = "joins a call made with under from another fiber";
const otherPlugin = "concludes invalid a call under another plugin's call";
const copied = "concludes invalid a call under a copy of a running call's Call";
const children = "ends as interrupted every child of a call that returns";
const shutdown = "interrupts every call whose handler has not ended before it closes plugin scopes";
const stubborn = "gives a handler that ignores the interruption 1 second";
const callerTimeout = "is the caller's timeout when the caller sets one, before the spec's";
const callerOverHandler = "is the caller's timeout when the caller sets one, before the handler's";
const specTimeout = "is the spec's timeout, before the kernel's default";
const handlerTimeout = "is the handler's timeout for its input, before the kernel's default";
const defaultTimeout = "is the kernel's default of 10 minutes";
const recording = "gets the interrupted outcome inside its own uninterruptible region";
const waits = "ends only once the handler has ended";
const items = "streams the handler's items encoded with the output schema";
const streamFailures = "fails with Invalid for an action that does not stream";
const shutdownEndsStream = "ends its handler's stream at shutdown before plugin scopes close";
const parentEnds = "ends when the call it was made under ends";
const services = "gets the settings and the data directory the host handed over";
const order = "runs once after every setup returned, its handlers by plugin name";
const parentEndsDecode =
  "ends as interrupted a child whose input still decodes when its parent ends";
const shutdownEndsDecode = "ends as interrupted a call whose input still decodes";
const dropDecode = "ends when the subscriber drops it while its input decodes";
const callerDecode = "ends interrupted only once the input is decoded";
const selfInterrupts =
  "concludes interrupted, as a value, when the input's decoding or the output's";
const ownResult =
  "gives that result as the outcome, past its timeout and once its caller is interrupted";
const encodeOpens = "gets the handler's outcome inside its own uninterruptible region, even when";

export default [
  {
    id: "kernel: a call is interruptible while it concludes",
    file: "packages/kernel/src/dispatch.ts",
    find: "  call: (caller, name, input, options = {}) =>\n    Effect.uninterruptible(",
    replace: "  call: (caller, name, input, options = {}) =>\n    Effect.interruptible(",
    catcher: { test: runCallTest, title: waits },
  },
  {
    id: "kernel: a call by name dies on a defect outside the handler",
    file: "packages/kernel/src/dispatch.ts",
    find: "        Effect.catchDefect((defect) => unexpected(name, Cause.die(defect))),\n",
    replace: "",
    catcher: { test: kernelTest, title: outcomes },
  },
  {
    id: "kernel: a subscription rejected at admission ends empty",
    file: "packages/kernel/src/dispatch.ts",
    find: '            code === "interrupted"',
    replace: "            true",
    catcher: { test: subscriptionTest, title: streamFailures },
  },
  {
    id: "kernel: the catalog lists nothing",
    file: "packages/kernel/src/dispatch.ts",
    find: "  catalog: Effect.sync(() => catalogOf(actions.values())),",
    replace: "  catalog: Effect.sync(() => catalogOf([])),",
    catcher: { test: kernelTest, title: catalog },
  },
  {
    id: "kernel: the kernel waits for the handler without letting the caller interrupt it",
    file: "packages/kernel/src/run-call.ts",
    find: "      Effect.interruptible(Effect.timeoutOption(Fiber.await(running.fiber), limit)),",
    replace: "      Effect.timeoutOption(Fiber.await(running.fiber), limit),",
    catcher: { test: runCallTest, title: recording },
  },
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
    id: "kernel: the spec's timeout beats the caller's",
    file: "packages/kernel/src/run-call.ts",
    find: "timeout ?? handler.timeout?.(input) ?? action.timeout ?? defaultTimeout;",
    replace: "handler.timeout?.(input) ?? action.timeout ?? timeout ?? defaultTimeout;",
    catcher: { test: runCallTest, title: callerTimeout },
  },
  {
    id: "kernel: the handler's timeout beats the caller's",
    file: "packages/kernel/src/run-call.ts",
    find: "timeout ?? handler.timeout?.(input) ?? action.timeout ?? defaultTimeout;",
    replace: "handler.timeout?.(input) ?? timeout ?? action.timeout ?? defaultTimeout;",
    catcher: { test: runCallTest, title: callerOverHandler },
  },
  {
    id: "kernel: the handler's timeout is ignored",
    file: "packages/kernel/src/run-call.ts",
    find: "timeout ?? handler.timeout?.(input) ?? action.timeout ?? defaultTimeout;",
    replace: "timeout ?? action.timeout ?? defaultTimeout;",
    catcher: { test: runCallTest, title: handlerTimeout },
  },
  {
    id: "kernel: the spec's timeout is ignored",
    file: "packages/kernel/src/run-call.ts",
    find: "timeout ?? handler.timeout?.(input) ?? action.timeout ?? defaultTimeout;",
    replace: "timeout ?? handler.timeout?.(input) ?? defaultTimeout;",
    catcher: { test: runCallTest, title: specTimeout },
  },
  {
    id: "kernel: the default timeout is 5 minutes",
    file: "packages/kernel/src/run-call.ts",
    find: "export const defaultTimeout = Duration.minutes(10);",
    replace: "export const defaultTimeout = Duration.minutes(5);",
    catcher: { test: runCallTest, title: defaultTimeout },
  },
  {
    id: "kernel: a handler's failure message is lost",
    file: "packages/kernel/src/run-call.ts",
    find: '    return Effect.succeed(failure("failed", error.value.message));',
    replace: '    return Effect.succeed(failure("failed", "failed"));',
    catcher: { test: kernelTest, title: outcomes },
  },
  {
    id: "kernel: an output is returned without encoding",
    file: "packages/kernel/src/run-call.ts",
    find: "    return encodeOutput(action, exit.value).pipe(",
    replace: "    return Effect.succeed(exit.value).pipe(",
    catcher: { test: kernelTest, title: outcomes },
  },
  {
    id: "kernel: a timed-out call reads as interrupted",
    file: "packages/kernel/src/run-call.ts",
    find: '    stopped === "timeout"',
    replace: '    stopped === "never"',
    catcher: { test: runCallTest, title: specTimeout },
  },
  {
    id: "kernel: a child interrupted by its parent's end does not say so",
    file: "packages/kernel/src/run-call.ts",
    find: '    stopped === "parent"',
    replace: '    stopped === "never"',
    catcher: { test: chainTest, title: children },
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
    id: "kernel: an input that does not decode keeps its call's id",
    file: "packages/kernel/src/admission.ts",
    find: "          registry.abandon(admitted.success),\n",
    replace: "          Effect.void,\n",
    catcher: { test: chainTest, title: reserved },
  },
  {
    id: "kernel: a call that fails before its handler starts keeps its call's id",
    file: "packages/kernel/src/dispatch.ts",
    find: "          Effect.onError(runCall(registry, admission, options.timeout), () =>\n            registry.abandon(admission),\n          ),\n",
    replace: "          runCall(registry, admission, options.timeout),\n",
    catcher: { test: kernelTest, title: outcomes },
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
    id: "kernel: a call waits for its input to decode after its parent ended",
    file: "packages/kernel/src/admission.ts",
    find: "    const wait = Effect.raceFirst(joined, stopped);",
    replace: "    const wait = joined;",
    catcher: { test: chainTest, title: parentEndsDecode },
  },
  {
    id: "kernel: a call shutdown stops while its input decodes blames its parent",
    file: "packages/kernel/src/admission.ts",
    find: '    stop === "parent"',
    replace: "    true",
    catcher: { test: chainTest, title: shutdownEndsDecode },
  },
  {
    id: "kernel: the decoding of a call that ended runs on",
    file: "packages/kernel/src/admission.ts",
    find: "          Effect.sync(() => decoding.interruptUnsafe()),\n",
    replace: "          Effect.void,\n",
    catcher: { test: subscriptionTest, title: dropDecode },
  },
  {
    id: "kernel: a subscriber cannot drop a subscription while its input decodes",
    file: "packages/kernel/src/admission.ts",
    find: '(mode === "subscribe" ? Effect.interruptible(wait) : wait)',
    replace: "wait",
    catcher: { test: subscriptionTest, title: dropDecode },
  },
  {
    id: "kernel: a caller can interrupt a call while its input decodes",
    file: "packages/kernel/src/admission.ts",
    find: '(mode === "subscribe" ? Effect.interruptible(wait) : wait)',
    replace: "Effect.interruptible(wait)",
    catcher: { test: runCallTest, title: callerDecode },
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
    find: "    if (parent.plugin !== by)",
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
    id: "kernel: shutdown has no step 1",
    file: "packages/kernel/src/boot.ts",
    find: "    yield* Effect.addFinalizer(() => calls.shutdown);\n",
    replace: "",
    catcher: { test: chainTest, title: shutdown },
  },
  {
    id: "kernel: a call made during shutdown runs",
    file: "packages/kernel/src/admission.ts",
    find: "    if (!registry.isOpen())",
    replace: "    if (false)",
    catcher: { test: chainTest, title: stubborn },
  },
  {
    id: "kernel: a stream query can be called and a query subscribed to",
    file: "packages/kernel/src/admission.ts",
    find: '    if (action.stream !== (mode === "subscribe"))',
    replace: "    if (false)",
    catcher: { test: kernelTest, title: outcomes },
  },
  {
    id: "kernel: an input with excess fields decodes",
    file: "packages/kernel/src/admission.ts",
    find: '{ onExcessProperty: "error" }',
    replace: '{ onExcessProperty: "ignore" }',
    catcher: { test: kernelTest, title: outcomes },
  },
  {
    id: "kernel: a schema issue keeps its line breaks",
    file: "packages/kernel/src/failure.ts",
    find: '  error.message.replaceAll(/\\s*\\n\\s*/gu, " ");',
    replace: "  error.message;",
    catcher: { test: kernelTest, title: outcomes },
  },
  {
    id: "kernel: Actions.call skips the requires check",
    file: "packages/kernel/src/actions.ts",
    find: "    action.plugin === caller.plugin || requires.includes(action.plugin)",
    replace: "    true",
    catcher: { test: actionsTest, title: requires },
  },
  {
    id: "kernel: Actions.call fails on an interrupted outcome",
    file: "packages/kernel/src/actions.ts",
    find: '      if (outcome.code === "interrupted") return yield* Effect.interrupt;\n',
    replace: "",
    catcher: { test: actionsTest, title: reasons },
  },
  {
    id: "kernel: Actions.call turns a timeout into Failed",
    file: "packages/kernel/src/actions.ts",
    find: "  timeout: (message: string) => new ActionFailed({ reason: new Timeout({ message }) }),",
    replace: "  timeout: (message: string) => ActionFailed.failed(message),",
    catcher: { test: actionsTest, title: reasons },
  },
  {
    id: "kernel: Actions.call can be interrupted while it encodes or decodes",
    file: "packages/kernel/src/actions.ts",
    find: "    Effect.uninterruptible(\n      Effect.gen(function* () {",
    replace: "    Effect.interruptible(\n      Effect.gen(function* () {",
    catcher: { test: actionsTest, title: encodeWait },
  },
  {
    id: "kernel: Actions.call can be interrupted while it encodes the input",
    file: "packages/kernel/src/actions.ts",
    find: "yield* isolated(encoded(action, input))",
    replace: "yield* encoded(action, input)",
    catcher: { test: actionsTest, title: encodeWait },
  },
  {
    id: "kernel: Actions.call can be interrupted while it decodes the output",
    file: "packages/kernel/src/actions.ts",
    find: "return yield* isolated(decoded(action, outcome.output));",
    replace: "return yield* decoded(action, outcome.output);",
    catcher: { test: actionsTest, title: decodeWait },
  },
  {
    id: "kernel: Actions.call fails with Failed for an output it cannot decode",
    file: "packages/kernel/src/actions.ts",
    find: "invalid(`invalid output from ${action.name}: ${issueOf(error)}`)",
    replace: "ActionFailed.failed(`invalid output from ${action.name}: ${issueOf(error)}`)",
    catcher: { test: actionsTest, title: reasons },
  },
  {
    id: "kernel: Actions.find finds a plugin that is off",
    file: "packages/kernel/src/actions.ts",
    find: "          dispatch.isOn(action.plugin)",
    replace: "          true",
    catcher: { test: actionsTest, title: find },
  },
  {
    id: "kernel: Actions.subscribe passes items on undecoded",
    file: "packages/kernel/src/actions.ts",
    find: "              decoded(action, item),",
    replace: "              Effect.succeed(item),",
    catcher: { test: subscriptionTest, title: items },
  },
  {
    id: "kernel: every plugin gets Kernel",
    file: "packages/kernel/src/caller.ts",
    find: "  return plugin.requires.includes(KernelApi.name)",
    replace: "  return true",
    catcher: { test: kernelTest, title: noKernel },
  },
  {
    id: "kernel: Kernel.call drops the caller's options",
    file: "packages/kernel/src/kernel.ts",
    find: "      call: (name, input, options) => dispatch.call(caller, name, input, options),",
    replace: "      call: (name, input) => dispatch.call(caller, name, input),",
    catcher: { test: chainTest, title: ids },
  },
  {
    id: "kernel: the catalog keeps the order the plugins were handed in",
    file: "packages/kernel/src/catalog.ts",
    find: "    .toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));",
    replace: ";",
    catcher: { test: kernelTest, title: catalog },
  },
  {
    id: "kernel: a subscription does not end with its call",
    file: "packages/kernel/src/subscription.ts",
    find: "    running.fiber.addObserver(() => Queue.endUnsafe(queue));\n",
    replace: "",
    catcher: { test: subscriptionTest, title: parentEnds },
  },
  {
    id: "kernel: shutdown leaves subscriptions running",
    file: "packages/kernel/src/call-registry.ts",
    find: "      if (live.size === 0) return Effect.void;\n",
    replace: "      return Effect.void;\n",
    catcher: { test: subscriptionTest, title: shutdownEndsStream },
  },
  {
    id: "kernel: a subscription streams items unencoded",
    file: "packages/kernel/src/subscription.ts",
    find: "        Effect.mapError(encodeOutput(action, item), (problem) =>",
    replace: "        Effect.mapError(Effect.succeed(item), (problem) =>",
    catcher: { test: subscriptionTest, title: items },
  },
  {
    id: "kernel: a subscriber interrupted by a parent's end while the stream waits on it",
    file: "packages/kernel/src/subscription.ts",
    find: "        Stream.runForEach(items, (item) => Queue.offer(queue, item)).pipe(\n          Effect.catch((error) => Queue.fail(queue, error)),\n",
    replace: "        Stream.runIntoQueue(items, queue).pipe(\n",
    catcher: { test: subscriptionTest, title: backpressure },
  },
  {
    id: "kernel: a failed stream ends without an error",
    file: "packages/kernel/src/subscription.ts",
    find: "          Effect.catch((error) => Queue.fail(queue, error)),\n",
    replace: "          Effect.ignore,\n",
    catcher: { test: subscriptionTest, title: streamFailures },
  },
  {
    id: "kernel: an item that does not encode is a defect",
    file: "packages/kernel/src/subscription.ts",
    find: "        Effect.mapError(encodeOutput(action, item), (problem) =>",
    replace: "        Effect.mapError(Effect.orDie(encodeOutput(action, item)), (problem) =>",
    catcher: { test: subscriptionTest, title: streamFailures },
  },
  {
    id: "kernel: a stream that dies ends without an error",
    file: "packages/kernel/src/subscription.ts",
    find: "  return Stream.fromEffect(\n    Effect.flatMap(unexpected(name, cause),",
    replace:
      "  return Stream.empty;\n  void Stream.fromEffect(\n    Effect.flatMap(unexpected(name, cause),",
    catcher: { test: subscriptionTest, title: streamFailures },
  },
  {
    id: "kernel: a failed stream loses its message",
    file: "packages/kernel/src/subscription.ts",
    find: "    return Stream.fail(ActionFailed.failed(error.value.message));",
    replace: '    return Stream.fail(ActionFailed.failed("failed"));',
    catcher: { test: subscriptionTest, title: streamFailures },
  },
  {
    id: "kernel: action handlers get no Actions or Kernel",
    file: "packages/kernel/src/boot.ts",
    find: "        actions.set(action.name, { action, handler, services: servicesAt });",
    replace: "        actions.set(action.name, { action, handler, services: () => services });",
    catcher: { test: chainTest, title: depth },
  },
  {
    id: "kernel: hook handlers get no Actions or Kernel",
    file: "packages/kernel/src/boot.ts",
    find: "        hooksFor(plugin.name, registry, () => servicesAt(undefined)),",
    replace: "        hooksFor(plugin.name, registry, () => services),",
    catcher: { test: setupTest, title: services },
  },
  {
    id: "kernel: hook handlers run without their plugin's services",
    file: "packages/kernel/src/hooks.ts",
    find: "          services: services(),",
    replace: "          services: Context.empty(),",
    catcher: { test: setupTest, title: services },
  },
  {
    id: "kernel: no hook handler is registered",
    file: "packages/kernel/src/hook-registry.ts",
    find: "        registered.push(registration);\n",
    replace: "",
    catcher: { test: startedTest, title: order },
  },
  {
    id: "kernel: a setup's first action gets no handler",
    file: "packages/kernel/src/action-table.ts",
    find: "  return Object.entries(actions).map(",
    replace: "  return Object.entries(actions).slice(1).map(",
    catcher: { test: kernelTest, title: outcomes },
  },
  {
    id: "kernel: an output JSON cannot represent is a success",
    file: "packages/kernel/src/output-encoding.ts",
    find: "    Effect.filterOrFail(isJson, ",
    replace: "    Effect.filterOrFail(() => true, ",
    catcher: { test: kernelTest, title: outcomes },
  },
  {
    id: "kernel: an output encoding that opens an interruptible region lets the caller's interruption into the conclusion",
    file: "packages/kernel/src/run-call.ts",
    find: "    return yield* isolated(conclude(admission, running, exit, limit));",
    replace: "    return yield* conclude(admission, running, exit, limit);",
    catcher: { test: runCallTest, title: encodeOpens },
  },
  {
    id: "kernel: code run apart from the caller runs in the caller's fiber",
    file: "packages/kernel/src/isolated.ts",
    find: "  Effect.flatMap(Effect.forkDetach(effect), Fiber.join);",
    replace: "  Effect.flatMap(Effect.void, () => effect);",
    catcher: { test: runCallTest, title: encodeOpens },
  },
  {
    id: "kernel: a subscription whose input decoding dies dies",
    file: "packages/kernel/src/dispatch.ts",
    find: "          Effect.catchDefect((defect) =>\n            Effect.map(unexpected(name, Cause.die(defect)), ({ message }) =>\n              Stream.fail(ActionFailed.failed(message)),\n            ),\n          ),\n",
    replace: "",
    catcher: { test: subscriptionTest, title: streamFailures },
  },
  {
    id: "kernel: an input decoding that interrupts itself interrupts the caller",
    file: "packages/kernel/src/admission.ts",
    find: "Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause) ? balked : exit,",
    replace: "exit,",
    catcher: { test: runCallTest, title: selfInterrupts },
  },
  {
    id: "kernel: an output encoding that interrupts itself interrupts the caller",
    file: "packages/kernel/src/run-call.ts",
    find: "      Effect.catchCauseIf(Cause.hasInterruptsOnly, () =>",
    replace: "      Effect.catchCauseIf(() => false, () =>",
    catcher: { test: runCallTest, title: selfInterrupts },
  },
  {
    id: "kernel: a handler's own result after the kernel stopped it is dropped",
    file: "packages/kernel/src/run-call.ts",
    find: '        : yield* running.stop(Exit.isSuccess(waited) ? "timeout" : "caller");',
    replace:
      '        : yield* Effect.as(running.stop(Exit.isSuccess(waited) ? "timeout" : "caller"), Exit.interrupt());',
    catcher: { test: runCallTest, title: ownResult },
  },
];
