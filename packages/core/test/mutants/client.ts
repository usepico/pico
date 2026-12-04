const client = "packages/core/src/client.test.ts";
const named = "calls an action by name with by and root Client and no parent";
const rules = "lets an action.call rule on /by/_tag or /root/_tag block a client's call";
const source = "packages/core/src/client.ts";

export default [
  {
    id: "the core layer outputs no Client",
    file: "packages/core/src/layer.ts",
    find: "        client(state, started.actionCall),\n",
    replace: "",
    catcher: { test: client, title: named },
  },
  {
    id: "a client's call is by the plugin that owns the action",
    file: source,
    find: "            by,\n            root: by,\n",
    replace:
      '            by: { _tag: "Plugin", id: entry.action.plugin },\n            root: by,\n',
    catcher: { test: client, title: named },
  },
  {
    id: "a client's call has the plugin that owns the action as its root",
    file: source,
    find: "            root: by,\n",
    replace: '            root: { _tag: "Plugin", id: entry.action.plugin },\n',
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
    find: "const entry = isActionName(action) ? state.registry.get(action) : undefined;",
    replace:
      'const entry = isActionName(action) ? [state.registry.get(action)].find((found) => found?.action.expose !== "never") : undefined;',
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
    find: "            session: options?.session,\n",
    replace: "            session: undefined,\n",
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
    find: "  Effect.logError(`${call.action} failed`, cause).pipe(",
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
];
