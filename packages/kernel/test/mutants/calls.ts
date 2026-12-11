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
const encodeWait = "lets an interruption that comes while it encodes the input take effect";
const decodeWait =
  "lets an interruption that comes while it decodes the handler's output take effect";
const backpressure = "ends when the call it was made under ends while the subscriber has not taken";
const depth = "runs a chain 16 calls deep, and concludes the 17th call invalid";
const children = "ends as interrupted every child of a call that returns";
const shutdown = "interrupts every call whose handler has not ended before it closes plugin scopes";
const stubborn = "gives a handler that ignores the interruption 1 second";
const callerTimeout = "is the caller's timeout when the caller sets one, before the spec's";
const callerOverHandler = "is the caller's timeout when the caller sets one, before the handler's";
const specTimeout = "is the spec's timeout, before the kernel's default";
const handlerTimeout = "is the handler's timeout for its input, before the kernel's default";
const defaultTimeout = "is the kernel's default of 5 seconds";
const recording = "gets the interrupted outcome inside its own uninterruptible region";
const waits = "ends only once the handler has ended";
const items = "streams the handler's items encoded with the output schema";
const streamFailures = "fails with Invalid for an action that does not stream";
const parentEnds = "ends when the call it was made under ends";
const services = "gets the settings and the data directory the host handed over";
const order = "runs once after every setup returned, its handlers by plugin name";
const parentEndsDecode =
  "ends as interrupted a child whose input still decodes when its parent ends";
const shutdownEndsDecode = "ends as interrupted a call whose input still decodes";
const dropDecode = "ends when the subscriber drops it while its input decodes";
const callerDecode =
  "concludes interrupted at once, without running the action or waiting for the decoding";
const selfInterrupts =
  "concludes interrupted, as a value, when the input's decoding or the output's";
const ownResult =
  "gives that result as the outcome, past its timeout and once its caller is interrupted";
const encodeOpens = "gets the handler's outcome inside its own uninterruptible region, even when";
const listens = "returns once the handler's setup finished";
const setupFails = "fails with Failed, and returns no stream, when the setup fails";
const setupTimeout =
  "fails with Timeout once the setup has run for the kernel's default of 5 seconds";
const setupLives =
  "keeps the setup's resources and the call's id until the subscriber's scope closes";
const setupDropped = "stops the call when the subscriber is interrupted while the setup runs";
const setupShutdown = "returns an empty stream when shutdown stops the setup";
const setupLate =
  "past the timeout, fails with the setup's own failure when the setup ends with one";
const admissionShutdown = "returns an empty stream when shutdown starts while its input decodes";
const rejected = "fails with Invalid for an input that does not decode, and with Denied";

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
    find: '          failed.code === "interrupted"',
    replace: "          true",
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
    id: "kernel: the default timeout is 10 minutes",
    file: "packages/kernel/src/run-call.ts",
    find: "export const defaultTimeout = Duration.seconds(5);",
    replace: "export const defaultTimeout = Duration.minutes(10);",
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
    id: "kernel: a call waits for its input to decode after its parent ended",
    file: "packages/kernel/src/admission.ts",
    find: "Effect.interruptible(Effect.raceFirst(joined, stopped))",
    replace: "Effect.interruptible(joined)",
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
    find: "          Effect.sync(() => checking.interruptUnsafe()),\n",
    replace: "          Effect.void,\n",
    catcher: { test: subscriptionTest, title: dropDecode },
  },
  {
    id: "kernel: a subscriber cannot drop a subscription while its input decodes",
    file: "packages/kernel/src/admission.ts",
    find: "Effect.interruptible(Effect.raceFirst(joined, stopped))",
    replace: "Effect.raceFirst(joined, stopped)",
    catcher: { test: subscriptionTest, title: dropDecode },
  },
  {
    id: "kernel: a caller's interruption waits for the decoding",
    file: "packages/kernel/src/admission.ts",
    find: "Effect.interruptible(Effect.raceFirst(joined, stopped))",
    replace: "Effect.raceFirst(joined, stopped)",
    catcher: { test: runCallTest, title: callerDecode },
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
    file: "packages/kernel/src/failure.ts",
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
    find: "          return Stream.mapEffect(items, (item) => decoded(action, item));",
    replace: "          return items;",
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
    id: "kernel: shutdown during a subscription's admission fails subscribe",
    file: "packages/kernel/src/dispatch.ts",
    find: "            ? Effect.succeed(Stream.empty)\n",
    replace: "            ? Effect.fail(failedFor.failed(failed.message))\n",
    catcher: { test: subscriptionTest, title: admissionShutdown },
  },
  {
    id: "kernel: a setup's own failure past the timeout gives Timeout",
    file: "packages/kernel/src/subscription.ts",
    find: '  if (Cause.hasInterruptsOnly(cause))\n    return stopped === "timeout"',
    replace:
      '  if (stopped === "timeout" || Cause.hasInterruptsOnly(cause))\n    return stopped === "timeout"',
    catcher: { test: subscriptionTest, title: setupLate },
  },
  {
    id: "kernel: a subscription rejected at admission fails its stream, not subscribe",
    file: "packages/kernel/src/dispatch.ts",
    find: "            : Effect.fail(failedFor[failed.code](failed.message)),",
    replace: "            : Effect.succeed(Stream.fail(failedFor[failed.code](failed.message))),",
    catcher: { test: subscriptionTest, title: rejected },
  },
  {
    id: "kernel: subscribe returns before the handler's setup finishes",
    file: "packages/kernel/src/subscription.ts",
    find: "      const stream = yield* setupOf(admission);\n      yield* Deferred.succeed(ready, Exit.void);\n",
    replace:
      "      yield* Deferred.succeed(ready, Exit.void);\n      const stream = yield* setupOf(admission);\n",
    catcher: { test: subscriptionTest, title: listens },
  },
  {
    id: "kernel: a setup's scope closes when the setup ends",
    file: "packages/kernel/src/subscription.ts",
    find: "      const stream = yield* setupOf(admission);\n",
    replace: "      const stream = yield* Effect.scoped(setupOf(admission));\n",
    catcher: { test: subscriptionTest, title: setupLives },
  },
  {
    id: "kernel: a setup has no time limit",
    file: "packages/kernel/src/subscription.ts",
    find: "Effect.timeoutOption(Deferred.await(ready), defaultTimeout)",
    replace: "Effect.timeoutOption(Deferred.await(ready), Duration.infinity)",
    catcher: { test: subscriptionTest, title: setupTimeout },
  },
  {
    id: "kernel: a setup that times out makes an empty stream",
    file: "packages/kernel/src/subscription.ts",
    find: '    return stopped === "timeout"',
    replace: '    return stopped === "never"',
    catcher: { test: subscriptionTest, title: setupTimeout },
  },
  {
    id: "kernel: a subscriber cannot drop a subscription while its setup runs",
    file: "packages/kernel/src/subscription.ts",
    find: "      Effect.interruptible(Effect.timeoutOption(Deferred.await(ready), defaultTimeout)),",
    replace: "      Effect.timeoutOption(Deferred.await(ready), defaultTimeout),",
    catcher: { test: subscriptionTest, title: setupDropped },
  },
  {
    id: "kernel: a setup's failure loses its message",
    file: "packages/kernel/src/subscription.ts",
    find: '    return Effect.fail(failure("failed", error.value.message));',
    replace: '    return Effect.fail(failure("failed", "failed"));',
    catcher: { test: subscriptionTest, title: setupFails },
  },
  {
    id: "kernel: a setup that dies makes an empty stream",
    file: "packages/kernel/src/subscription.ts",
    find: "  return Effect.flatMap(unexpected(name, cause), Effect.fail);",
    replace: "  return Effect.succeed(Stream.empty);",
    catcher: { test: subscriptionTest, title: setupFails },
  },
  {
    id: "kernel: a setup that yields no stream counts as one",
    file: "packages/kernel/src/subscription.ts",
    find: "(Stream.isStream(stream) ? Effect.succeed(stream) : noStream())",
    replace: "Effect.succeed(stream)",
    catcher: { test: subscriptionTest, title: setupFails },
  },
  {
    id: "kernel: a handler that returns a stream runs it as its setup",
    file: "packages/kernel/src/subscription.ts",
    find: "Effect.isEffect(result) ? (result as Setup) : noStream()",
    replace: "result as Setup",
    catcher: { test: subscriptionTest, title: setupFails },
  },
  {
    id: "kernel: shutdown during a setup fails the subscription",
    file: "packages/kernel/src/subscription.ts",
    find: "      : Effect.succeed(Stream.empty);",
    replace: '      : Effect.fail(failure("failed", "stopped"));',
    catcher: { test: subscriptionTest, title: setupShutdown },
  },
  {
    id: "kernel: a subscription does not end with its call",
    file: "packages/kernel/src/subscription.ts",
    find: "      Queue.endUnsafe(queue);\n",
    replace: "",
    catcher: { test: subscriptionTest, title: parentEnds },
  },
  {
    id: "kernel: a subscription streams items unencoded",
    file: "packages/kernel/src/subscription.ts",
    find: "      Effect.mapError(encodeOutput(action, item), (problem) =>",
    replace: "      Effect.mapError(Effect.succeed(item), (problem) =>",
    catcher: { test: subscriptionTest, title: items },
  },
  {
    id: "kernel: a subscriber interrupted by a parent's end while the stream waits on it",
    file: "packages/kernel/src/subscription.ts",
    find: "      yield* Stream.runForEach(itemsOf(action, stream), (item) => Queue.offer(queue, item)).pipe(\n        Effect.catch((error) => Queue.fail(queue, error)),\n      );\n",
    replace: "      yield* Stream.runIntoQueue(itemsOf(action, stream), queue);\n",
    catcher: { test: subscriptionTest, title: backpressure },
  },
  {
    id: "kernel: a failed stream ends without an error",
    file: "packages/kernel/src/subscription.ts",
    find: "        Effect.catch((error) => Queue.fail(queue, error)),\n",
    replace: "        Effect.ignore,\n",
    catcher: { test: subscriptionTest, title: streamFailures },
  },
  {
    id: "kernel: an item that does not encode is a defect",
    file: "packages/kernel/src/subscription.ts",
    find: "      Effect.mapError(encodeOutput(action, item), (problem) =>",
    replace: "      Effect.mapError(Effect.orDie(encodeOutput(action, item)), (problem) =>",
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
    id: "kernel: a setup's finalizer that dies after the stream ends goes unseen",
    file: "packages/kernel/src/subscription.ts",
    find: "          started && !Cause.hasInterruptsOnly(cause)\n",
    replace: "          started && Cause.hasInterruptsOnly(cause)\n",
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
    find: "        actions.set(action.name, { action, handler, services: owner.services });",
    replace: "        actions.set(action.name, { action, handler, services: () => services });",
    catcher: { test: chainTest, title: depth },
  },
  {
    id: "kernel: hook handlers get no Actions or Kernel",
    file: "packages/kernel/src/hooks.ts",
    find: "          services: owner.services,",
    replace: "          services: (current) => Context.pick(Hooks)(owner.services(current)),",
    catcher: { test: setupTest, title: services },
  },
  {
    id: "kernel: hook handlers run without their plugin's services",
    file: "packages/kernel/src/hooks.ts",
    find: "          services: owner.services,",
    replace: "          services: () => Context.empty(),",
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
    find: "        Effect.catchDefect((defect) =>\n          Effect.flatMap(unexpected(name, Cause.die(defect)), Effect.fail),\n        ),\n",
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
