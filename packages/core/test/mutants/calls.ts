const actions = "packages/core/src/actions.test.ts";
const outcomes = "packages/core/src/outcomes.test.ts";
const replyCalls = "packages/core/src/reply-calls.test.ts";
const view = "gives each handler its call";
const depth = "runs a chain of 16 nested calls";
const sameName = "never runs another plugin's action of the same name";
const encoded = "even before the call's input is encoded";
const reasons = "reaches a typed caller as an ActionFailed whose reason";

export default [
  {
    id: "a call to an undeclared plugin runs",
    file: "packages/core/src/actions.ts",
    find: "    declared.has(action.plugin)\n",
    replace: "    true\n",
    catcher: { test: actions, title: "dies with UndeclaredDependency" },
  },
  {
    id: "find offers an action of a plugin that is not loaded",
    file: "packages/core/src/actions.ts",
    find: "state.registry.get(action.name)?.action.plugin === action.plugin",
    replace: "true",
    catcher: {
      test: actions,
      title: "fails with invalid for an optional plugin that is not loaded",
    },
  },
  {
    id: "find offers another plugin's action of the same name",
    file: "packages/core/src/actions.ts",
    find: "state.registry.get(action.name)?.action.plugin === action.plugin",
    replace: "state.registry.has(action.name)",
    catcher: { test: actions, title: sameName },
  },
  {
    id: "a call runs another plugin's action of the same name",
    file: "packages/core/src/actions.ts",
    find: "if (entry === undefined || entry.action.plugin !== action.plugin)",
    replace: "if (entry === undefined)",
    catcher: { test: actions, title: sameName },
  },
  {
    id: "a call to a plugin that is not loaded fails as failed",
    file: "packages/core/src/actions.ts",
    find: 'return failure("invalid", `${action.name} cannot run: ${action.plugin} is not loaded`);',
    replace:
      'return failure("failed", `${action.name} cannot run: ${action.plugin} is not loaded`);',
    catcher: {
      test: actions,
      title: "fails with invalid for an optional plugin that is not loaded",
    },
  },
  {
    id: "a failed call reaches its typed caller as Invalid",
    file: "packages/core/src/actions.ts",
    find: "failed: (message) => ActionFailed.failed(message),",
    replace: "failed: (message) => new ActionFailed({ reason: new Invalid({ message }) }),",
    catcher: { test: outcomes, title: reasons },
  },
  {
    id: "an invalid call reaches its typed caller as Denied",
    file: "packages/core/src/actions.ts",
    find: "invalid: (message) => new ActionFailed({ reason: new Invalid({ message }) }),",
    replace: "invalid: (message) => new ActionFailed({ reason: new Denied({ message }) }),",
    catcher: { test: outcomes, title: reasons },
  },
  {
    id: "a denied call reaches its typed caller as Invalid",
    file: "packages/core/src/actions.ts",
    find: "denied: (message) => new ActionFailed({ reason: new Denied({ message }) }),",
    replace: "denied: (message) => new ActionFailed({ reason: new Invalid({ message }) }),",
    catcher: { test: outcomes, title: reasons },
  },
  {
    id: "a call that timed out reaches its typed caller as Invalid",
    file: "packages/core/src/actions.ts",
    find: "timeout: (message) => new ActionFailed({ reason: new Timeout({ message }) }),",
    replace: "timeout: (message) => new ActionFailed({ reason: new Invalid({ message }) }),",
    catcher: { test: outcomes, title: reasons },
  },
  {
    id: "an interrupted call reaches its typed caller as ActionFailed",
    file: "packages/core/src/actions.ts",
    find: "    ? Effect.interrupt\n",
    replace: "    ? Effect.fail(ActionFailed.failed(failed.message))\n",
    catcher: { test: actions, title: "interrupting its caller" },
  },
  {
    id: "a handler's ActionFailed keeps the callee's Denied",
    file: "packages/core/src/invoke.ts",
    find: 'failure("failed", error.reason.message)',
    replace: 'failure(error.reason._tag === "Denied" ? "denied" : "failed", error.reason.message)',
    catcher: { test: outcomes, title: "lets a callee's ActionFailed through" },
  },
  {
    id: "a handler's ActionFailed keeps the callee's Invalid",
    file: "packages/core/src/invoke.ts",
    find: 'failure("failed", error.reason.message)',
    replace:
      'failure(error.reason._tag === "Invalid" ? "invalid" : "failed", error.reason.message)',
    catcher: { test: outcomes, title: "lets a callee's ActionFailed through" },
  },
  {
    id: "a handler's ActionFailed keeps the callee's Timeout",
    file: "packages/core/src/invoke.ts",
    find: 'failure("failed", error.reason.message)',
    replace:
      'failure(error.reason._tag === "Timeout" ? "timeout" : "failed", error.reason.message)',
    catcher: { test: outcomes, title: "lets a callee's ActionFailed through" },
  },
  {
    id: "typed input reaches the handlers unencoded",
    file: "packages/core/src/actions.ts",
    find: `            Schema.encodeUnknownEffect(action.input)(input, {
              disableChecks: true,
              onExcessProperty: "error",
            }),`,
    replace: "            Effect.succeed(input as Schema.Json),",
    catcher: {
      test: "packages/core/src/action-call.test.ts",
      title: "see a typed input as the JSON its schema encodes it to",
    },
  },
  {
    id: "a typed input is checked before the action.call handlers decide",
    file: "packages/core/src/actions.ts",
    find: "              disableChecks: true,\n",
    replace: "              disableChecks: false,\n",
    catcher: { test: outcomes, title: "runs once an action.call handler repairs a typed input" },
  },
  {
    id: "a typed input's extra fields are dropped",
    file: "packages/core/src/actions.ts",
    find: '              onExcessProperty: "error",\n',
    replace: '              onExcessProperty: "ignore",\n',
    catcher: { test: outcomes, title: "is invalid when a typed input carries a field" },
  },
  {
    id: "a call does work before it joins its parent's chain",
    file: "packages/core/src/actions.ts",
    find: "      const link = yield* state.next(by);\n",
    replace: `      yield* Effect.ignore(Schema.encodeUnknownEffect(action.input)(input));
      const link = yield* state.next(by);
`,
    catcher: { test: actions, title: encoded },
  },
  {
    id: "a call records no session",
    file: "packages/core/src/actions.ts",
    find: "        session: options?.session,\n",
    replace: "        session: undefined,\n",
    catcher: { test: actions, title: "records the plugin whose handler sends an input" },
  },
  {
    id: "top-level call ids start with c",
    file: "packages/core/src/call-chain.ts",
    find: "CallId.make(`p${++last}`)",
    replace: "CallId.make(`c${++last}`)",
    catcher: { test: actions, title: view },
  },
  {
    id: "a child id does not start with its parent's",
    file: "packages/core/src/call-chain.ts",
    find: "CallId.make(`${parent.id}/${++parent.children}`)",
    replace: "CallId.make(`${parent.id}.${++parent.children}`)",
    catcher: { test: actions, title: view },
  },
  {
    id: "a child's root is its own caller",
    file: "packages/core/src/call-chain.ts",
    find: "if (parent !== undefined) return yield* childOf(parent);",
    replace: "if (parent !== undefined) return { ...(yield* childOf(parent)), root: by };",
    catcher: { test: actions, title: view },
  },
  {
    id: "a call after its parent ended still counts as its child",
    file: "packages/core/src/call-chain.ts",
    find: "link === undefined || Deferred.isDoneUnsafe(link.returned) ? undefined : link",
    replace: "link",
    catcher: { test: actions, title: "background work that outlived its parent" },
  },
  {
    id: "the chain allows 17 calls",
    file: "packages/core/src/call-chain.ts",
    find: "link.depth > depthLimit",
    replace: "link.depth > depthLimit + 1",
    catcher: { test: actions, title: depth },
  },
  {
    id: "the depth limit applies after the action.call handlers decide",
    file: "packages/core/src/call-chain.ts",
    find: "    link.depth > depthLimit\n      ? Effect.succeed({",
    replace: "    false\n      ? Effect.succeed({",
    also: [
      {
        file: "packages/core/src/invoke.ts",
        find: `    if (decision._tag === "Block") return failure("denied", decision.message);
`,
        replace: `    if (decision._tag === "Block") return failure("denied", decision.message);
    if (link.depth > 16)
      return failure("invalid", \`\${call.action} would make the call chain longer than 16\`);
`,
      },
    ],
    catcher: { test: actions, title: depth },
  },
  {
    id: "the depth limit applies after the input is encoded",
    file: "packages/core/src/call-chain.ts",
    find: "    link.depth > depthLimit\n      ? Effect.succeed({",
    replace: "    false\n      ? Effect.succeed({",
    also: [
      {
        file: "packages/core/src/invoke.ts",
        find: "  const { call, link, input, options } = request;\n",
        replace: `  const { call, link, input, options } = request;
  if (link.depth > 16)
    return Effect.succeed(
      failure("invalid", \`\${call.action} would make the call chain longer than 16\`),
    );
`,
      },
    ],
    catcher: { test: actions, title: "gives the 17th call invalid before it encodes its input" },
  },
  {
    id: "a session action runs without a session",
    file: "packages/core/src/invoke.ts",
    find: "if (action.session && call.session === undefined)",
    replace: "if (false)",
    catcher: { test: outcomes, title: "needs a session when the call carries none" },
  },
  {
    id: "a Block fails as failed",
    file: "packages/core/src/invoke.ts",
    find: 'return failure("denied", decision.message);',
    replace: 'return failure("failed", decision.message);',
    catcher: { test: outcomes, title: "is denied with the message" },
  },
  {
    id: "the handler gets the input from before the action.call handlers",
    file: "packages/core/src/invoke.ts",
    find: "Schema.decodeEffect(action.input)(decision.input,",
    replace: "Schema.decodeEffect(action.input)(input,",
    catcher: {
      test: "packages/core/src/action-call.test.ts",
      title: "all continuing run the action once",
    },
  },
  {
    id: "extra input fields are dropped",
    file: "packages/core/src/invoke.ts",
    find: '{ onExcessProperty: "error" }',
    replace: '{ onExcessProperty: "ignore" }',
    catcher: { test: outcomes, title: "has a field the schema lacks" },
  },
  {
    id: "the action's timeout wins over the caller's",
    file: "packages/core/src/invoke.ts",
    find: "options?.timeout ?? action.timeout ??",
    replace: "action.timeout ?? options?.timeout ??",
    catcher: { test: outcomes, title: "after the caller's timeout" },
  },
  {
    id: "the action's fixed timeout is ignored",
    file: "packages/core/src/invoke.ts",
    find: "options?.timeout ?? action.timeout ??",
    replace: "options?.timeout ??",
    catcher: { test: outcomes, title: "after the action's fixed timeout" },
  },
  {
    id: "the timeout an action computes from its input is ignored",
    file: "packages/core/src/invoke.ts",
    find: "handler.timeout?.(decoded.success) ?? actionTimeout",
    replace: "actionTimeout",
    catcher: { test: outcomes, title: "computes from its input" },
  },
  {
    id: "the core's action timeout is 5 minutes",
    file: "packages/core/src/invoke.ts",
    find: "const actionTimeout = Duration.minutes(10);",
    replace: "const actionTimeout = Duration.minutes(5);",
    catcher: { test: outcomes, title: "after the core's 10 minutes" },
  },
  {
    id: "the action's timeout covers the action.call handlers",
    file: "packages/core/src/invoke.ts",
    find: "      const decision = yield* restore(decide(handlers, call, action, input));",
    replace: `      const started = yield* Clock.currentTimeMillis;
      const decision = yield* restore(decide(handlers, call, action, input));
      const spent = Duration.millis((yield* Clock.currentTimeMillis) - started);`,
    also: [
      {
        find: "?? actionTimeout;\n",
        replace: "?? actionTimeout;\n      const left = Duration.subtract(timeout, spent);\n",
      },
      { find: "timeLimited(link, timeout, restore)", replace: "timeLimited(link, left, restore)" },
      {
        find: 'import * as Context from "effect/Context";',
        replace:
          'import * as Clock from "effect/Clock";\nimport * as Context from "effect/Context";',
      },
    ],
    catcher: { test: outcomes, title: "starts the action's timeout after" },
  },
  {
    id: "a timeout fails as failed",
    file: "packages/core/src/invoke.ts",
    find: `        return failure(
          "timeout",`,
    replace: `        return failure(
          "failed",`,
    catcher: { test: outcomes, title: "after the action's fixed timeout" },
  },
  {
    id: "ActionFailed gives invalid",
    file: "packages/core/src/invoke.ts",
    find: "ActionFailed: (error) => Effect.succeed(handlerFailure(error)),",
    replace: 'ActionFailed: (error) => Effect.succeed(failure("invalid", error.reason.message)),',
    catcher: { test: outcomes, title: "is failed with the handler's own message" },
  },
  {
    id: "a defect is not logged",
    file: "packages/core/src/invoke.ts",
    find: "  logFailure(`${call.action} failed`, cause, message).pipe(",
    replace: "  Effect.void.pipe(",
    catcher: { test: outcomes, title: "is failed when the handler dies" },
  },
  {
    id: "output skips its schema",
    file: "packages/core/src/invoke.ts",
    find: "const encoded = yield* Schema.encodeUnknownEffect(entry.action.output)(yield* exit);",
    replace: "const encoded = (yield* exit) as Schema.Json;",
    catcher: { test: outcomes, title: "returns output its schema rejects" },
  },
  {
    id: "output that is not JSON counts as a success",
    file: "packages/core/src/invoke.ts",
    find: "    if (!Schema.is(Schema.Json)(encoded))\n",
    replace: "    if (false)\n",
    catcher: { test: replyCalls, title: "whose output is not JSON gets failed" },
  },
  {
    id: "output that is not JSON fails without a log",
    file: "packages/core/src/invoke.ts",
    find: "return yield* logged(call, entry, encoded, `${call.action} returned output that is not JSON`);",
    replace: 'return failure("failed", `${call.action} returned output that is not JSON`);',
    catcher: { test: replyCalls, title: "whose output is not JSON gets failed" },
  },
  {
    id: "a handler runs with its caller's services",
    file: "packages/core/src/invoke.ts",
    find: ": entry.handler.run(input, request.call).pipe(withOwnServices(entry.services));",
    replace: ": (entry.handler.run(input, request.call) as never);",
    catcher: { test: actions, title: "records the plugin whose handler sends an input" },
  },
  {
    id: "a handler's calls are not its children",
    file: "packages/core/src/invoke.ts",
    find: "    Effect.provideService(CallChain, link),\n",
    replace: "",
    catcher: { test: actions, title: view },
  },
  {
    id: "a call never ends for its children",
    file: "packages/core/src/call-chain.ts",
    find: "  return Effect.ensuring(bounded, Deferred.succeed(link.returned, undefined));",
    replace: "  return bounded;",
    also: [
      {
        find: "            Effect.ensuring(Deferred.succeed(link.returned, undefined)),\n",
        replace: "",
      },
    ],
    catcher: { test: actions, title: "background work that outlived its parent" },
  },
  {
    id: "a child outlives its parent",
    file: "packages/core/src/call-chain.ts",
    find: "    parent === undefined\n      ? admitted\n",
    replace: "    parent === undefined || true\n      ? admitted\n",
    catcher: { test: actions, title: "ends a call made by work its parent forked" },
  },
  {
    id: "a call starts before it watches its parent",
    file: "packages/core/src/call-chain.ts",
    find: "      : Effect.raceFirst(\n          Deferred.await(",
    replace: "      : Effect.raceFirst(\n          admitted,\n          Deferred.await(",
    also: [
      {
        find: "                : Effect.never,\n            ),\n          ),\n          admitted,\n        );",
        replace: "                : Effect.never,\n            ),\n          ),\n        );",
      },
    ],
    catcher: { test: actions, title: encoded },
  },
  {
    id: "a plugin's call fails where a model's call would write its result",
    file: "packages/core/src/actions.ts",
    find: "            () => Effect.void,\n",
    replace: '            () => Effect.die("a plugin\'s call has no row to write"),\n',
    catcher: { test: actions, title: "returns the output of the action it calls" },
  },
  {
    id: "a call to a plugin that is not loaded says why before what cannot run",
    file: "packages/core/src/actions.ts",
    find: "`${action.name} cannot run: ${action.plugin} is not loaded`",
    replace: "`${action.plugin} is not loaded, so ${action.name} cannot run`",
    catcher: {
      test: actions,
      title: "fails with invalid for an optional plugin that is not loaded",
    },
  },
];
