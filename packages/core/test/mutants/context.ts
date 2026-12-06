const hooks = "packages/core/src/context-hooks.test.ts";
const conversion = "packages/core/src/core-apply.test.ts";
const retry = "packages/core/src/retry.test.ts";
const providers = "packages/core/src/providers.test.ts";

export default [
  {
    id: "context hooks run in registration order",
    file: "packages/core/src/startup.ts",
    find: 'context: yield* hookOrder("context", kept(collected.context)),',
    replace: "context: kept(collected.context),",
    catcher: { test: hooks, title: "run in action.call handler order" },
  },
  {
    id: "an Off plugin keeps its provider",
    file: "packages/core/src/startup.ts",
    find: "providers: yield* providersByName(kept(collected.providers)),",
    replace: "providers: yield* providersByName(collected.providers.splice(0)),",
    catcher: { test: providers, title: "drops the provider of a plugin that ends Off" },
  },
  {
    id: "context hooks ignore their options",
    file: "packages/core/src/hooks.ts",
    find: "register.context({ owner, hook, options: options ?? {}, services: services() }),",
    replace: "register.context({ owner, hook, options: {}, services: services() }),",
    catcher: { test: hooks, title: "run in action.call handler order" },
  },
  {
    id: "every HookOrder failure names action.call",
    file: "packages/core/src/hook-order.ts",
    find: "reason: new HookOrder({ hook, conflict, plugins: [...new Set(plugins)] }),",
    replace:
      'reason: new HookOrder({ hook: "action.call", conflict, plugins: [...new Set(plugins)] }),',
    catcher: { test: hooks, title: "when before and after form a cycle" },
  },
  {
    id: "a failing context hook fails the load of the session",
    file: "packages/core/src/context-hooks.ts",
    find: "      Effect.catchCause(keep),\n",
    replace: `      Effect.catchCause((cause) =>
        cause.reasons.some((reason) => reason._tag === "Fail")
          ? Effect.failCause(cause)
          : keep(cause),
      ),
`,
    catcher: { test: hooks, title: "by failing, dying, interrupting itself or running past" },
  },
  {
    id: "a context hook that dies fails the load of the session",
    file: "packages/core/src/context-hooks.ts",
    find: "      Effect.catchCause(keep),\n",
    replace: `      Effect.catchCause((cause) =>
        cause.reasons.some((reason) => reason._tag === "Die")
          ? Effect.failCause(cause)
          : keep(cause),
      ),
`,
    catcher: { test: hooks, title: "by failing, dying, interrupting itself or running past" },
  },
  {
    id: "a context hook's failure is not logged",
    file: "packages/core/src/context-hooks.ts",
    find: "      Effect.logWarning(\n        `the context.${step} hook",
    replace: "      Effect.logDebug(\n        `the context.${step} hook",
    catcher: { test: hooks, title: "by failing, dying, interrupting itself or running past" },
  },
  {
    id: "a context hook runs without a timeout",
    file: "packages/core/src/context-hooks.ts",
    find: `      Effect.timeoutOrElse({
        duration: timeout,
        orElse: () => Effect.fail(\`it ran longer than \${Duration.format(timeout)}\`),
      }),
`,
    replace: "",
    catcher: { test: hooks, title: "by failing, dying, interrupting itself or running past" },
  },
  {
    id: "a context hook's declared timeout is ignored",
    file: "packages/core/src/context-hooks.ts",
    find: "const timeout = registration.options.timeout ?? hookTimeout;",
    replace: "const timeout = hookTimeout;",
    catcher: { test: hooks, title: "only after the timeout it declares" },
  },
  {
    id: "a context hook may send",
    file: "packages/core/src/context-hooks.ts",
    find: "      Effect.provideService(InContextHook, marker),\n",
    replace: "",
    catcher: { test: hooks, title: "dies, also through an action the hook calls" },
  },
  {
    id: "a context hook runs with the run's services",
    file: "packages/core/src/context-hooks.ts",
    find: "    withOwnServices(registration.services),\n",
    replace: "",
    catcher: { test: hooks, title: "dies, also through an action the hook calls" },
  },
  {
    id: "Sessions.send inside a context hook is allowed",
    file: "packages/core/src/sessions.ts",
    find: "          if ((yield* InContextHook).running)\n",
    replace: "          if (false)\n",
    catcher: { test: hooks, title: "dies, also through an action the hook calls" },
  },
  {
    id: "entry hooks do not run",
    file: "packages/core/src/session-context.ts",
    find: "        Effect.map(runEntry(hooks, applied.context, entry), (context) => ({",
    replace: "        Effect.map(Effect.succeed(applied.context), (context) => ({",
    catcher: { test: hooks, title: "run every init once per load" },
  },
  {
    id: "init hooks do not run",
    file: "packages/core/src/session-context.ts",
    find: "        context: yield* runInit(hooks, empty),",
    replace: "        context: empty,",
    catcher: { test: hooks, title: "run every init once per load" },
  },
  {
    id: "a load applies only the last entry",
    file: "packages/core/src/session-context.ts",
    find: "      return yield* Effect.reduce(entries, () => initial, apply);",
    replace: "      return yield* Effect.reduce(entries.slice(-1), () => initial, apply);",
    catcher: { test: conversion, title: "turns inputs into user messages" },
  },
  {
    id: "the empty Context offers actions exposed never",
    file: "packages/core/src/offered-actions.ts",
    find: 'expose === "never" ? [] : [{ name, description, input: jsonSchemaOf(input), expose }],',
    replace: "[{ name, description, input: jsonSchemaOf(input), expose }],",
    catcher: {
      test: conversion,
      title: "holds the session row and every action not exposed never",
    },
  },
  {
    id: "the offered actions keep registry order",
    file: "packages/core/src/offered-actions.ts",
    find: "    .toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));",
    replace: ";",
    catcher: {
      test: conversion,
      title: "holds the session row and every action not exposed never",
    },
  },
  {
    id: "an offered input schema accepts extra properties",
    file: "packages/core/src/offered-actions.ts",
    find: '    onExcessProperty: "error",\n',
    replace: "",
    catcher: {
      test: conversion,
      title: "holds the session row and every action not exposed never",
    },
  },
  {
    id: "an input that arrives during a model call stays before the reply",
    file: "packages/core/src/core-apply.ts",
    find: 'const unseen = (message: Message) => message.role === "user" && message.seq > reply.seen;',
    replace: "const unseen = (_message: Message) => false;",
    catcher: { test: conversion, title: "while the model generates comes after that reply" },
  },
  {
    id: "a result goes last, after inputs that arrived during its reply's calls",
    file: "packages/core/src/core-apply.ts",
    find: "  if (asked === -1) return [...messages, result];",
    replace: "  return [...messages, result];",
    catcher: { test: conversion, title: "while the reply's calls run comes after every result" },
  },
  {
    id: "a result goes right after its reply, before earlier results",
    file: "packages/core/src/core-apply.ts",
    find: '  while (messages[at]?.role === "result") at++;\n',
    replace: "",
    catcher: { test: conversion, title: "turns inputs into user messages" },
  },
  {
    id: "a Failure's text is its message alone",
    file: "packages/core/src/result-text.ts",
    find: ": Effect.succeed(`${outcome.code}: ${outcome.message}`);",
    replace: ": Effect.succeed(outcome.message);",
    catcher: { test: conversion, title: "turns inputs into user messages" },
  },
  {
    id: "the assistant message drops native",
    file: "packages/core/src/core-apply.ts",
    find: "      ...(reply.native === undefined ? {} : { native: reply.native }),\n",
    replace: "",
    catcher: { test: conversion, title: "turns inputs into user messages" },
  },
  {
    id: "an Error is not a stall",
    file: "packages/core/src/core-apply.ts",
    find: 'if (result._tag === "Error")\n        return Effect.succeed({ ...built, lastSeq, stalls: built.stalls + 1 });',
    replace: 'if (result._tag === "Error")\n        return Effect.succeed({ ...built, lastSeq });',
    catcher: { test: retry, title: "ends the run Failed at the fifth Error" },
  },
  {
    id: "progress does not reset the stall count",
    file: "packages/core/src/core-apply.ts",
    find: "      return Effect.succeed({\n        lastSeq,\n        stalls: 0,\n        reply: {",
    replace:
      "      return Effect.succeed({\n        lastSeq,\n        stalls: built.stalls,\n        reply: {",
    also: [
      {
        find: "    ...built,\n    lastSeq: seq,\n    stalls: 0,\n",
        replace: "    ...built,\n    lastSeq: seq,\n",
      },
    ],
    catcher: { test: retry, title: "counts Errors since the last Reply or action-result" },
  },
  {
    id: "a new run keeps the stall count of the last one",
    file: "packages/core/src/core-apply.ts",
    find: '    case "run-start":\n      return Effect.succeed({ ...built, lastSeq, stalls: 0 });',
    replace: '    case "run-start":\n      return Effect.succeed({ ...built, lastSeq });',
    catcher: { test: retry, title: "starts fresh at each run" },
  },
  {
    id: "a result renders no matter whether its output decodes",
    file: "packages/core/src/result-text.ts",
    find: '      Effect.catchTag("SchemaError", () => Effect.succeed(jsonText(output))),\n',
    replace: "",
    catcher: { test: conversion, title: "no longer decodes" },
  },
  {
    id: "a result never renders",
    file: "packages/core/src/result-text.ts",
    find: "    if (entry === undefined || render === undefined) return Effect.succeed(jsonText(output));",
    replace: "    return Effect.succeed(jsonText(output));",
    catcher: { test: conversion, title: "turns inputs into user messages" },
  },
  {
    id: "a render that throws fails the load",
    file: "packages/core/src/result-text.ts",
    find: "Effect.try(() => render(decoded)).pipe(",
    replace: "Effect.sync(() => render(decoded)).pipe(",
    catcher: { test: conversion, title: "turns inputs into user messages" },
  },
  {
    id: "a context hook that interrupts itself fails the load of the session",
    file: "packages/core/src/context-hooks.ts",
    find: "      Effect.catchCause(keep),\n",
    replace: `      Effect.catchCause((cause) =>
        cause.reasons.some((reason) => reason._tag === "Interrupt")
          ? Effect.failCause(cause)
          : keep(cause),
      ),
`,
    catcher: { test: hooks, title: "by failing, dying, interrupting itself or running past" },
  },
  {
    id: "a context hook's mark outlives the hook",
    file: "packages/core/src/context-hooks.ts",
    find: "      Effect.ensuring(Effect.sync(() => (marker.running = false))),\n",
    replace: "",
    catcher: {
      test: hooks,
      title: "goes through from work the hook started once the hook has returned",
    },
  },
  {
    id: "a failing context hook's warning joins the Context it keeps to the failure with so",
    file: "packages/core/src/context-hooks.ts",
    find: "`the context.${step} hook of ${registration.owner} failed; the Context keeps what it had before the hook`",
    replace:
      "`the context.${step} hook of ${registration.owner} failed, so the Context keeps what it had before it`",
    catcher: { test: hooks, title: "leaves the Context it was given, and is logged" },
  },
  {
    id: "Sessions.send inside a context hook says why before what it refuses",
    file: "packages/core/src/sessions.ts",
    find: "`${from} cannot send an input from inside a context hook: a context hook cannot append to pico.db; send it outside the hook`",
    replace:
      "`${from} sent an input from inside a context hook; a context hook cannot append to pico.db, so send it outside the hook`",
    catcher: { test: hooks, title: "dies, also through an action the hook calls" },
  },
];
