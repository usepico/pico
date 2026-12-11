const hooksTest = "packages/kernel/src/hooks.test.ts";
const actionCallTest = "packages/kernel/src/action-call.test.ts";
const startedTest = "packages/kernel/src/started.test.ts";

const fold =
  "passes each handler the value the previous one returned, and Hooks.run returns the last";
const skips = "skips a handler that fails, throws, runs past its timeout";
const children = "runs the calls of its handlers as children of the call it runs under";
const misuse = "is a defect when a plugin registers a handler outside its setup";
const passes = "passes the input of each Continue to the next handler and to the action";
const failHook = "fails Hooks.run with HookFailed when a handler fails or throws";
const failTimeout = "fails Hooks.run with HookFailed when a handler runs past its timeout";
const otherPolicy =
  "is a defect when the hook Hooks.run gets declares an onFailure other than the API its plugin was defined with";
const mapped = "lets an action handler turn HookFailed into its outcome";
const blocks = "denies the call with the message of a Block";
const denied = "makes Actions.call fail with the reason Denied";
const own = "skips the handlers of the plugin that made the call";
const failClosed = "denies the call when a handler fails, throws, runs past its timeout";
const parentOf = "runs the calls of a handler as children of the checked call's parent";
const subscribed = "runs for a subscription";
const json = "concludes invalid, before any handler runs, a call whose input JSON cannot represent";
const extraKeys =
  "passes on the value a handler returned, with keys the hook's schema does not define";
const frozen = "denies the call when a handler writes to the call";
const undefinedKeys = "drops the keys whose value is undefined from the input";
const beforeHandlerTest = "packages/kernel/src/before-handler.test.ts";
const callerGuard =
  "concludes interrupted at once, without running the action or waiting for the handler, and frees its id";
const guardLoop = "stops a loop of handlers that call the checked action of each other";
const circular =
  "concludes invalid a call or a subscription whose input holds a circular reference";
const deep = "takes an input 50,000 levels deep";
const everyDepth = "drops the keys whose value is undefined at every depth";
const shutdownWaits = "and ends the shutdown only once it ends";

export default [
  {
    id: "kernel: a hook handler gets the value Hooks.run started with",
    file: "packages/kernel/src/run-hook.ts",
    find: "      const ran = yield* runHandler(run, registration, folded);",
    replace: "      const ran = yield* runHandler(run, registration, value);",
    catcher: { test: hooksTest, title: fold },
  },
  {
    id: "kernel: Hooks.run returns the value it started with",
    file: "packages/kernel/src/run-hook.ts",
    find: "    return folded;",
    replace: "    return value;",
    catcher: { test: hooksTest, title: fold },
  },
  {
    id: "kernel: a hook handler's value is not checked against the hook's schema",
    file: "packages/kernel/src/hooks.ts",
    find: "    matches(value)",
    replace: "    true",
    catcher: { test: hooksTest, title: skips },
  },
  {
    id: "kernel: a plugin may run another plugin's hook",
    file: "packages/kernel/src/hooks.ts",
    find: "          const own = Object.values(owner.hooks).find(({ name }) => name === hook.name);",
    replace: "          const own = hook;",
    catcher: { test: startedTest, title: misuse },
  },
  {
    id: "kernel: a plugin-defined hook's handlers call as roots",
    file: "packages/kernel/src/hooks.ts",
    find: "            { lingering, under: current, check: checkedBy(schema), onFailure: own.onFailure },",
    replace:
      "            { lingering, under: undefined, check: checkedBy(schema), onFailure: own.onFailure },",
    catcher: { test: hooksTest, title: children },
  },
  {
    id: "kernel: a hook handler may call only under its own plugin's calls",
    file: "packages/kernel/src/call-registry.ts",
    find: "    if (request.under !== undefined && parent.plugin !== by)",
    replace: "    if (parent.plugin !== by)",
    catcher: { test: hooksTest, title: children },
  },
  {
    id: "kernel: no hook has handlers once boot ordered them",
    file: "packages/kernel/src/hook-registry.ts",
    find: "    handlers: (hook) => ordered?.get(hook) ?? [],",
    replace: "    handlers: () => [],",
    catcher: { test: hooksTest, title: fold },
  },
  {
    id: "kernel: a plugin's own hooks are unknown to Hooks.run",
    file: "packages/kernel/src/plugin.ts",
    find: "  hooks: entry.definition.api.hooks,",
    replace: "  hooks: {},",
    catcher: { test: hooksTest, title: fold },
  },
  {
    id: "kernel: no call runs the action-call hook",
    file: "packages/kernel/src/admission.ts",
    find: "      checkCall(call, live.parent?.call, input).pipe(",
    replace: "      Effect.succeed(input).pipe(",
    catcher: { test: actionCallTest, title: blocks },
  },
  {
    id: "kernel: an action-call handler's calls are roots",
    file: "packages/kernel/src/admission.ts",
    find: "      checkCall(call, live.parent?.call, input).pipe(",
    replace: "      checkCall(call, undefined, input).pipe(",
    catcher: { test: actionCallTest, title: parentOf },
  },
  {
    id: "kernel: an action-call handler's calls are children of the checked call",
    file: "packages/kernel/src/admission.ts",
    find: "      checkCall(call, live.parent?.call, input).pipe(",
    replace: "      checkCall(call, call, input).pipe(",
    catcher: { test: actionCallTest, title: parentOf },
  },
  {
    id: "kernel: an input JSON cannot represent reaches the action-call hook",
    file: "packages/kernel/src/json-form.ts",
    find: "      if (!Number.isFinite(visited)) return Result.fail(unrepresentable);\n",
    replace: "",
    catcher: { test: actionCallTest, title: json },
  },
  {
    id: "kernel: a denied subscription fails with Invalid",
    file: "packages/kernel/src/dispatch.ts",
    find: "            : Effect.fail(failedFor[failed.code](failed.message)),",
    replace: "            : Effect.fail(failedFor.invalid(failed.message)),",
    catcher: { test: actionCallTest, title: subscribed },
  },
  {
    id: "kernel: a failing action-call handler is skipped",
    file: "packages/kernel/src/action-call.ts",
    find: "      onFailure: hook.onFailure,",
    replace: '      onFailure: "skip",',
    catcher: { test: actionCallTest, title: failClosed },
  },
  {
    id: "kernel: a denied call does not say which plugin's handler failed",
    file: "packages/kernel/src/action-call.ts",
    find: "`${call.action} did not run, because the ${hook.name} handler of ${registration.owner} ${why(ran)}`",
    replace: "`${call.action} did not run, because a ${hook.name} handler ${why(ran)}`",
    catcher: { test: actionCallTest, title: failClosed },
  },
  {
    id: "kernel: a timed-out action-call handler reads as failed",
    file: "packages/kernel/src/run-hook.ts",
    find: '    : ran._tag === "TimedOut"',
    replace: "    : false",
    catcher: { test: actionCallTest, title: failClosed },
  },
  {
    id: "kernel: a Block does not stop later action-call handlers",
    file: "packages/kernel/src/action-call.ts",
    find: '      until: ({ decision }) => decision._tag === "Block",\n',
    replace: "",
    catcher: { test: actionCallTest, title: blocks },
  },
  {
    id: "kernel: a Block's message is not the outcome's",
    file: "packages/kernel/src/action-call.ts",
    find: '        ? Effect.fail(failure("denied", decision.message))',
    replace: '        ? Effect.fail(failure("denied", "blocked"))',
    catcher: { test: actionCallTest, title: denied },
  },
  {
    id: "kernel: an action-call handler's changes to the call reach the next handler",
    file: "packages/kernel/src/action-call.ts",
    find: "        Effect.map(checked(value), ({ decision }) => ({\n          call,\n",
    replace:
      "        Effect.map(checked(value), ({ call: returned, decision }) => ({\n          call: returned,\n",
    catcher: { test: actionCallTest, title: passes },
  },
  {
    id: "kernel: the action gets the input the call was made with",
    file: "packages/kernel/src/action-call.ts",
    find: "        : Effect.succeed(decision.input),",
    replace: "        : Effect.succeed(input),",
    catcher: { test: actionCallTest, title: passes },
  },
  {
    id: "kernel: a hook handler's value loses the keys the hook's schema does not define",
    file: "packages/kernel/src/hooks.ts",
    find: "      ? Effect.succeed(value)",
    replace: "      ? Effect.succeed(Result.getOrThrow(decoded(value)))",
    catcher: { test: hooksTest, title: extraKeys },
  },
  {
    id: "kernel: a plugin may run its hook before every plugin was set up",
    file: "packages/kernel/src/hooks.ts",
    find: "          if (!registry.isOrdered()) return Effect.die(tooEarly(owner.name, hook));\n",
    replace: "",
    catcher: { test: startedTest, title: misuse },
  },
  {
    id: "kernel: a handler may write to the call the kernel hands it",
    file: "packages/kernel/src/call-registry.ts",
    find: "          call: Object.freeze({ id, action: request.action, by: request.by, chain }),",
    replace: "          call: { id, action: request.action, by: request.by, chain },",
    catcher: { test: actionCallTest, title: frozen },
  },
  {
    id: "kernel: a handler may write to the chain of the call the kernel hands it",
    file: "packages/kernel/src/call-registry.ts",
    find: "        const chain = Object.freeze(",
    replace: "        const chain = Array.from(",
    catcher: { test: actionCallTest, title: frozen },
  },
  {
    id: "kernel: a handler may write to a frame of the chain the kernel hands it",
    file: "packages/kernel/src/call-registry.ts",
    find: "                Object.freeze({",
    replace: "                ({",
    catcher: { test: actionCallTest, title: frozen },
  },
  {
    id: "kernel: an input key whose value is undefined makes the call invalid",
    file: "packages/kernel/src/json-form.ts",
    find: "      : Object.entries(visited).filter(([, item]) => item !== undefined);",
    replace: "      : Object.entries(visited);",
    catcher: { test: actionCallTest, title: undefinedKeys },
  },
  {
    id: "kernel: an input key whose value is undefined is dropped only at the top",
    file: "packages/kernel/src/json-form.ts",
    find: "      : Object.entries(visited).filter(([, item]) => item !== undefined);",
    replace:
      "      : Object.entries(visited).filter(([, item]) => item !== undefined || path.size > 1);",
    catcher: { test: actionCallTest, title: everyDepth },
  },
  {
    id: "kernel: an input may hold an object that is not a plain object",
    file: "packages/kernel/src/json-form.ts",
    find: "    if (!Array.isArray(visited) && !isRecord(visited)) return Result.fail(unrepresentable);",
    replace:
      '    if (!Array.isArray(visited) && typeof visited !== "object") return Result.fail(unrepresentable);',
    catcher: { test: actionCallTest, title: everyDepth },
  },
  {
    id: "kernel: an input with a circular reference reads as a value JSON cannot represent",
    file: "packages/kernel/src/json-form.ts",
    find: "    if (path.has(visited)) return Result.fail(circular);",
    replace: "    if (path.has(visited)) return Result.fail(unrepresentable);",
    catcher: { test: actionCallTest, title: circular },
  },
  {
    id: "kernel: an input value two branches share reads as a circular reference",
    file: "packages/kernel/src/json-form.ts",
    find: "      path.delete(step.value);\n",
    replace: "",
    catcher: { test: actionCallTest, title: circular },
  },
  {
    id: "kernel: an input nested past 10,000 levels reads as a circular reference",
    file: "packages/kernel/src/json-form.ts",
    find: "    if (path.has(visited)) return Result.fail(circular);",
    replace: "    if (path.has(visited) || path.size >= 10_000) return Result.fail(circular);",
    catcher: { test: actionCallTest, title: deep },
  },
  {
    id: "kernel: shutdown does not wait for an action-call handler that ignores its interruption",
    file: "packages/kernel/src/run-hook.ts",
    find: "      const fiber = yield* FiberSet.run(\n        lingering,\n        Effect.suspend(",
    replace: "      const fiber = yield* Effect.forkDetach(\n        Effect.suspend(",
    catcher: { test: beforeHandlerTest, title: shutdownWaits },
  },
  {
    id: "kernel: a caller's interruption waits for the action-call hook",
    file: "packages/kernel/src/admission.ts",
    find: "Effect.interruptible(Effect.raceFirst(joined, stopped))",
    replace: "Effect.raceFirst(joined, stopped)",
    catcher: { test: beforeHandlerTest, title: guardLoop },
  },
  {
    id: "kernel: a caller interrupted before the handler runs gets no outcome",
    file: "packages/kernel/src/admission.ts",
    find: "      Effect.catchCauseIf(Cause.hasInterruptsOnly, () =>",
    replace: "      Effect.catchCauseIf(() => false, () =>",
    catcher: { test: beforeHandlerTest, title: callerGuard },
  },
  {
    id: "kernel: the action-call handlers of the plugin that made the call run",
    file: "packages/kernel/src/action-call.ts",
    find: "    handlers.filter(({ owner }) => owner !== call.by),",
    replace: "    handlers,",
    catcher: { test: actionCallTest, title: own },
  },
  {
    id: "kernel: a handler gets the action-call input the call started with, not the last Continue's",
    file: "packages/kernel/src/action-call.ts",
    find: '          decision: decision._tag === "Continue" ? Decision.continue(decision.input) : decision,',
    replace:
      '          decision: decision._tag === "Continue" ? Decision.continue(input) : decision,',
    catcher: { test: actionCallTest, title: passes },
  },
  {
    id: "kernel: pico/kernel/action-call skips a failing handler [the kernel API says skip]",
    file: "packages/kernel-api/src/kernel.ts",
    find: '      value: ActionCall,\n      onFailure: "fail",',
    replace: '      value: ActionCall,\n      onFailure: "skip",',
    catcher: { test: actionCallTest, title: failClosed },
  },
  {
    id: "kernel: a fail hook skips a failing handler",
    file: "packages/kernel/src/hooks.ts",
    find: "check: checkedBy(schema), onFailure: own.onFailure },",
    replace: 'check: checkedBy(schema), onFailure: "skip" },',
    catcher: { test: hooksTest, title: failHook },
  },
  {
    id: "kernel: Hooks.run runs a copy of its hook that declares another onFailure",
    file: "packages/kernel/src/hooks.ts",
    find: "          if (own.onFailure !== hook.onFailure)\n            return Effect.die(otherPolicy(owner.name, hook, own));\n",
    replace: "",
    catcher: { test: hooksTest, title: otherPolicy },
  },
  {
    id: "kernel: HookFailed names the plugin that runs the hook, not the one whose handler broke",
    file: "packages/kernel/src/hooks.ts",
    find: "      plugin: registration.owner,",
    replace: "      plugin: hook.plugin,",
    catcher: { test: hooksTest, title: failHook },
  },
  {
    id: "kernel: HookFailed's message does not say why the handler broke",
    file: "packages/kernel/src/hooks.ts",
    find: "failed, because the handler of ${registration.owner} ${why(ran)}`,",
    replace: "failed, because the handler of ${registration.owner} failed`,",
    catcher: { test: hooksTest, title: failTimeout },
  },
  {
    id: "kernel: a fail hook logs no line for the handler that stopped it",
    file: "packages/kernel/src/hooks.ts",
    find: "failed; the hook stops and fails`,",
    replace: "failed; the hook goes on without it`,",
    catcher: { test: hooksTest, title: failHook },
  },
  {
    id: "kernel: a fail hook's failure does not reach the action's outcome",
    file: "packages/kernel/src/hooks.ts",
    find: "          ).pipe(Effect.catch((broken) => Effect.flip(failedBy(own, broken))));",
    replace: "          ).pipe(Effect.catch(() => Effect.succeed(value)));",
    catcher: { test: hooksTest, title: mapped },
  },
  {
    id: "kernel: a fail hook runs the handlers after the one that failed",
    file: "packages/kernel/src/run-hook.ts",
    find: "      else return yield* Effect.fail({ registration, ran } as BrokenBy<F>);",
    replace:
      "      else {\n        broken ??= { registration, ran } as BrokenBy<F>;\n        continue;\n      }\n    }\n    if (broken !== undefined) return yield* Effect.fail(broken);\n    {",
    also: [
      {
        find: "    let folded = value;\n",
        replace: "    let folded = value;\n    let broken: BrokenBy<F> | undefined;\n",
      },
    ],
    catcher: { test: hooksTest, title: failHook },
  },
];
