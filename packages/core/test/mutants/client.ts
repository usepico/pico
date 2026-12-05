const client = "packages/core/src/client.test.ts";
const named = "calls an action by name with by and root Client and no parent";
const rules = "lets an action.call rule on /by/_tag or /root/_tag block a client's call";
const source = "packages/core/src/client.ts";
const unprintable = (kind: string) =>
  `turns a handler's defect into failed with a text message, for ${kind}`;
const providers = "packages/core/src/providers.test.ts";
const rejected = (kind: string) => `that dies with ${kind} gives an Error Rejected entry with text`;

export default [
  {
    id: "the core layer outputs no Client",
    file: "packages/core/src/layer.ts",
    find: "hookOrders(started), clients)",
    replace: "hookOrders(started))",
    catcher: { test: client, title: named },
  },
  {
    id: "a client's call is by the plugin that owns the action",
    file: source,
    find: "          by,\n          root: by,\n",
    replace: '          by: { _tag: "Plugin", id: entry.action.plugin },\n          root: by,\n',
    catcher: { test: client, title: named },
  },
  {
    id: "a client's call has the plugin that owns the action as its root",
    file: source,
    find: "          root: by,\n",
    replace: '          root: { _tag: "Plugin", id: entry.action.plugin },\n',
    catcher: { test: client, title: rules },
  },
  {
    id: "a client's call ids look like a plugin's",
    file: source,
    find: "`client-${++last}`",
    replace: "`p${++last}`",
    catcher: { test: client, title: named },
  },
  {
    id: "a client's call skips the action.call handlers",
    file: source,
    find: "invoke(entry, actionCall,",
    replace: "invoke(entry, [],",
    catcher: { test: client, title: rules },
  },
  {
    id: "a client's call runs the action.call handlers in the order their plugins registered them",
    file: source,
    find: "invoke(entry, actionCall,",
    replace: "invoke(entry, actionCall.toReversed(),",
    catcher: {
      test: client,
      title: "runs the action.call handlers in the order Core.HookOrders lists",
    },
  },
  {
    id: "a client cannot call an action never offered to the model",
    file: source,
    find: "      isActionName(action) ? state.registry.get(action) : undefined;",
    replace:
      '      isActionName(action) ? [state.registry.get(action)].find((found) => found?.action.expose !== "never") : undefined;',
    catcher: { test: client, title: named },
  },
  {
    id: "an unknown name a client calls gets no closest names among actions never offered to the model",
    file: source,
    find: "unknownName(action, [...state.registry.keys()])",
    replace:
      'unknownName(action, [...state.registry.values()].filter((found) => found.action.expose !== "never").map((found) => found.action.name))',
    catcher: { test: client, title: "gives invalid for a name no plugin registered" },
  },
  {
    id: "a client's session never reaches its call",
    file: source,
    find: "const { call, link } = yield* opened(entry, options?.session);\n            return yield* linked(",
    replace:
      "const { call, link } = yield* opened(entry, undefined);\n            return yield* linked(",
    catcher: { test: client, title: "needs a session for an action that declares one" },
  },
  {
    id: "a client's timeout is ignored",
    file: source,
    find: "{ call, link, input, options }",
    replace: "{ call, link, input, options: undefined }",
    catcher: { test: client, title: "ends a call at the client's timeout before the action's own" },
  },
  {
    id: "a client's call joins the call it is made in",
    file: source,
    find: "const link = yield* rootLink(id, by, state.concluding);",
    replace: "const link = yield* (state as ActionsState).next(by);",
    catcher: { test: client, title: "is a call of its own" },
  },
  {
    id: "a client's call cannot be interrupted",
    file: source,
    find: "invoke(entry, actionCall, { call, link, input, options }, () => Effect.void),",
    replace:
      "Effect.uninterruptible(invoke(entry, actionCall, { call, link, input, options }, () => Effect.void)),",
    catcher: { test: client, title: "stops the handler when the client's fiber is interrupted" },
  },
  {
    id: "a client's extra input fields are dropped",
    file: "packages/core/src/invoke.ts",
    find: '{ onExcessProperty: "error" }',
    replace: '{ onExcessProperty: "ignore" }',
    catcher: { test: client, title: "decodes the input with the action's schema" },
  },
  {
    id: "a client's call of a session action runs without a session",
    file: "packages/core/src/invoke.ts",
    find: "if (action.session && call.session === undefined)",
    replace: "if (false)",
    catcher: { test: client, title: "needs a session for an action that declares one" },
  },
  {
    id: "a client's call whose handler dies is not logged",
    file: "packages/core/src/invoke.ts",
    find: "  logFailure(`${call.action} failed`, cause, message).pipe(",
    replace: "  Effect.void.pipe(",
    catcher: { test: client, title: "turns a handler's defect into failed and logs it" },
  },
  {
    id: "Delegate runs calls inside a client's call",
    file: "packages/core/src/delegate.ts",
    find: '      ? Delegate.of({ call: () => refused("Delegate needs a call the model made") })\n      : forModel(call, link, asked);',
    replace:
      "      ? forModel(call, link, { run: { session: call.session as never, runStart: 0 as never }, offered: [] })\n      : forModel(call, link, asked);",
    catcher: {
      test: client,
      title: "runs a delegating action, whose every Delegate.call gets invalid",
    },
  },
  {
    id: "a client's call records what a Delegate.call inside it was refused",
    file: "packages/core/src/delegate.ts",
    find: '      ? Delegate.of({ call: () => refused("Delegate needs a call the model made") })\n',
    replace:
      '      ? Delegate.of({ call: (action, input) => Effect.andThen(call.session === undefined ? Effect.void : Effect.orDie(store.append(call.session, "action-result", { _tag: "Nested", call: `${link.id}/1`, parent: call.id, action: action as ActionName, input: input as Schema.Json, outcome: failure("invalid", "Delegate needs a call the model made") })), refused("Delegate needs a call the model made")) })\n',
    catcher: { test: client, title: "writes nothing to pico.db" },
  },
  {
    id: "a defect that is not an Error becomes text through String",
    file: "packages/core/src/defect-message.ts",
    find: "      : Formatter.format(defect);",
    replace: "      : String(defect);",
    catcher: { test: client, title: unprintable("an object with no prototype") },
  },
  {
    id: "a defect whose message cannot be read escapes as a defect",
    file: "packages/core/src/defect-message.ts",
    find: '  try {\n    const text = candidate(defect);\n    return typeof text === "string" ? text : unprintable;\n  } catch {\n    return unprintable;\n  }\n',
    replace:
      '  const text = candidate(defect);\n  return typeof text === "string" ? text : unprintable;\n',
    catcher: { test: providers, title: rejected("an Error whose message getter throws") },
  },
  {
    id: "an Error's message that is not a string becomes the failure's message",
    file: "packages/core/src/defect-message.ts",
    find: 'return typeof text === "string" ? text : unprintable;',
    replace: "return text as string;",
    catcher: { test: client, title: unprintable("an Error whose message is a number") },
  },
  {
    id: "a client's call whose handler dies with a defect String cannot read dies too",
    file: "packages/core/src/invoke.ts",
    find: "logged(call, entry, cause, defectMessage(Cause.squash(cause)))",
    replace:
      'logged(call, entry, cause, [Cause.squash(cause)].map((defect) => (defect instanceof Error ? defect.message : String(defect)))[0] ?? "")',
    catcher: { test: client, title: unprintable("an object with no prototype") },
  },
  {
    id: "a failure the logger cannot print escapes as a defect",
    file: "packages/core/src/log-failure.ts",
    find: "    Effect.catchDefect(() => Effect.logError(title, message)),\n",
    replace: "",
    catcher: { test: providers, title: rejected("an Error whose message getter throws") },
  },
  {
    id: "a client's call logs its failure with a logger that may throw",
    file: "packages/core/src/invoke.ts",
    find: "  logFailure(`${call.action} failed`, cause, message).pipe(\n",
    replace: "  Effect.logError(`${call.action} failed`, cause).pipe(\n",
    catcher: { test: client, title: unprintable("an Error whose message getter throws") },
  },
];
