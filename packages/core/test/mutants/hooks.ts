const hooks = "packages/core/src/action-call.test.ts";
const order = "packages/core/src/hook-order.test.ts";
const rules = "packages/core/src/rule-match.test.ts";
const weir = "is tested against the call's facts as weir tests a rule";
const orders = "packages/core/src/hook-orders.test.ts";
const reported = "lists each core hook's handlers in the order core runs them";

export default [
  {
    id: "a plugin's own handlers decide its calls",
    file: "packages/core/src/action-call.ts",
    find: 'if (call.by._tag === "Plugin" && call.by.id === registration.owner) continue;',
    replace: "",
    catcher: {
      test: "packages/core/src/actions.test.ts",
      title: "skips a plugin's own action.call handlers",
    },
  },
  {
    id: "the last Block wins",
    file: "packages/core/src/action-call.ts",
    find: '      if (decision._tag === "Block") return decision;',
    replace: '      if (decision._tag === "Block") current = input;',
    catcher: { test: hooks, title: "the first Block wins" },
  },
  {
    id: "every handler sees the caller's input",
    file: "packages/core/src/action-call.ts",
    find: "      current = decision.input;\n",
    replace: "",
    catcher: { test: hooks, title: "the first Block wins" },
  },
  {
    id: "a failing handler fails the call",
    file: "packages/core/src/action-call.ts",
    find: "    Effect.catch(skip),\n",
    replace: "    Effect.catch((error) => Effect.succeed(Decision.block(String(error)))),\n",
    catcher: { test: hooks, title: "count as Continue and are logged" },
  },
  {
    id: "a handler that dies fails the call",
    file: "packages/core/src/action-call.ts",
    find: "    Effect.catchDefect(skip),\n",
    replace: "",
    catcher: { test: hooks, title: "count as Continue and are logged" },
  },
  {
    id: "a handler that interrupts itself lets the call run",
    file: "packages/core/src/action-call.ts",
    find: "    Effect.catch(skip),\n    Effect.catchDefect(skip),\n",
    replace: "    Effect.catchCause(skip),\n",
    catcher: {
      test: "packages/core/src/reply-calls.test.ts",
      title: "is not run when one of them interrupts itself, and gets an interrupted result",
    },
  },
  {
    id: "a failing handler is not logged",
    file: "packages/core/src/action-call.ts",
    find: `    Effect.logWarning(
      \`an action.call handler of`,
    replace: `    Effect.logDebug(
      \`an action.call handler of`,
    catcher: { test: hooks, title: "count as Continue and are logged" },
  },
  {
    id: "the core's handler timeout is 20 seconds",
    file: "packages/core/src/hook-timeout.ts",
    find: "export const hookTimeout = Duration.seconds(10);",
    replace: "export const hookTimeout = Duration.seconds(20);",
    catcher: { test: hooks, title: "run past the core's 10 seconds" },
  },
  {
    id: "a handler's declared timeout is ignored",
    file: "packages/core/src/action-call.ts",
    find: "const timeout = registration.options.timeout ?? hookTimeout;",
    replace: "const timeout = hookTimeout;",
    catcher: { test: hooks, title: "run up to the timeout they declare" },
  },
  {
    id: "an action.call handler runs with the caller's services",
    file: "packages/core/src/action-call.ts",
    find: "            withOwnServices(registration.services),\n",
    replace: "",
    catcher: {
      test: "packages/core/src/actions.test.ts",
      title: "made inside an action.call handler the call being decided",
    },
  },
  {
    id: "rules see no session",
    file: "packages/core/src/action-call.ts",
    find: "  ...(call.session === undefined ? {} : { session: call.session }),\n",
    replace: "",
    catcher: { test: rules, title: "sees the session and the parent" },
  },
  {
    id: "rules see no parent",
    file: "packages/core/src/action-call.ts",
    find: "  ...(call.parent === undefined ? {} : { parent: call.parent }),\n",
    replace: "",
    catcher: { test: rules, title: "sees the session and the parent" },
  },
  {
    id: "rules see the calling plugin as the action's plugin",
    file: "packages/core/src/action-call.ts",
    find: "  plugin: action.plugin,\n",
    replace: '  plugin: call.by._tag === "Plugin" ? call.by.id : action.plugin,\n',
    catcher: { test: rules, title: weir },
  },
  {
    id: "Eq treats a missing target as null",
    file: "packages/core/src/rule-match.ts",
    find: "      return resolve(root, rule.target) === rule.is;",
    replace: "      return (resolve(root, rule.target) ?? null) === rule.is;",
    catcher: { test: rules, title: weir },
  },
  {
    id: "Regex tests numbers as text",
    file: "packages/core/src/rule-match.ts",
    find: 'return typeof value === "string" && new RegExp(rule.regex, rule.flags).test(value);',
    replace:
      "return value !== undefined && new RegExp(rule.regex, rule.flags).test(String(value));",
    catcher: { test: rules, title: weir },
  },
  {
    id: "Exists is false for null",
    file: "packages/core/src/rule-match.ts",
    find: "      return resolve(root, rule.target) !== undefined;",
    replace: "      return resolve(root, rule.target) != null;",
    catcher: { test: rules, title: weir },
  },
  {
    id: "Some needs every element",
    file: "packages/core/src/rule-match.ts",
    find: "return Array.isArray(value) && value.some((element) => matches(rule.rule, element));",
    replace:
      "return Array.isArray(value) && value.every((element) => matches(rule.rule, element));",
    catcher: { test: rules, title: weir },
  },
  {
    id: "Some tests its rule against the root",
    file: "packages/core/src/rule-match.ts",
    find: "value.some((element) => matches(rule.rule, element))",
    replace: "value.some(() => matches(rule.rule, root))",
    catcher: { test: rules, title: weir },
  },
  {
    id: "Every is true for a value that is not an array",
    file: "packages/core/src/rule-match.ts",
    find: "return Array.isArray(value) && value.every((element) => matches(rule.rule, element));",
    replace:
      "return !Array.isArray(value) || value.every((element) => matches(rule.rule, element));",
    catcher: { test: rules, title: weir },
  },
  {
    id: "Or needs every rule",
    file: "packages/core/src/rule-match.ts",
    find: "      return rule.rules.some((inner) => matches(inner, root));",
    replace: "      return rule.rules.every((inner) => matches(inner, root));",
    catcher: { test: rules, title: weir },
  },
  {
    id: "pointer tokens stay escaped",
    file: "packages/core/src/rule-match.ts",
    find: "const key = JsonPointer.unescapeToken(token);",
    replace: "const key = token;",
    catcher: { test: rules, title: weir },
  },
  {
    id: "a pointer reaches an array's own properties",
    file: "packages/core/src/rule-match.ts",
    find: `    const present = Array.isArray(current)
      ? /^(?:0|[1-9]\\d*)$/u.test(key) && Number(key) < current.length
      : Object.hasOwn(current, key);`,
    replace: "    const present = Object.hasOwn(current, key);",
    catcher: { test: rules, title: weir },
  },
  {
    id: "a rule is registered without decoding",
    file: "packages/core/src/hooks.ts",
    find: "Schema.decodeEffect(Rule)(rule).pipe(",
    replace: "Effect.succeed(rule).pipe(",
    catcher: {
      test: "packages/core/src/load.test.ts",
      title: "registers a rule that does not decode",
    },
  },
  {
    id: "handlers ignore their own options",
    file: "packages/core/src/hooks.ts",
    find: "                options: options ?? {},\n",
    replace: "                options: {},\n",
    catcher: { test: order, title: "puts a handler after the plugins its after names" },
  },
  {
    id: 'before: "*" puts a handler in the middle group',
    file: "packages/core/src/hook-order.ts",
    find: 'before === "*" ? 0 : after === "*" ? 2 : 1',
    replace: 'after === "*" ? 2 : 1',
    catcher: { test: order, title: "first and after" },
  },
  {
    id: 'after: "*" puts a handler in the middle group',
    file: "packages/core/src/hook-order.ts",
    find: 'before === "*" ? 0 : after === "*" ? 2 : 1',
    replace: 'before === "*" ? 0 : 1',
    catcher: { test: order, title: "first and after" },
  },
  {
    id: "before constrains nothing",
    file: "packages/core/src/hook-order.ts",
    find: "      (listed(first.handler.options.before, then.owner) ||\n",
    replace: "      (false ||\n",
    catcher: { test: order, title: "puts a handler after the plugins its after names" },
  },
  {
    id: "after constrains nothing",
    file: "packages/core/src/hook-order.ts",
    find: "        listed(then.handler.options.after, first.owner));",
    replace: "        false);",
    catcher: { test: order, title: "puts a handler after the plugins its after names" },
  },
  {
    id: "one plugin's handlers run in reverse registration order",
    file: "packages/core/src/hook-order.ts",
    find: "first.owner === then.owner && first.index < then.index",
    replace: "first.owner === then.owner && first.index > then.index",
    catcher: { test: order, title: "is by plugin id" },
  },
  {
    id: "handlers run in reverse plugin id order",
    file: "packages/core/src/hook-order.ts",
    find: "            ? a.owner < b.owner\n",
    replace: "            ? a.owner > b.owner\n",
    catcher: { test: order, title: "is by plugin id" },
  },
  {
    id: "a group contradiction loads",
    file: "packages/core/src/hook-order.ts",
    find: "      if (against !== undefined) return yield*",
    replace: "      if (false) return yield*",
    catcher: { test: order, title: "in a group its own group contradicts" },
  },
  {
    id: 'a handler both before: "*" and after: "*" loads',
    file: "packages/core/src/hook-order.ts",
    find: '      if (node.handler.options.before === "*" && node.handler.options.after === "*")\n',
    replace: "      if (false)\n",
    catcher: { test: order, title: "in a group its own group contradicts" },
  },
  {
    id: "a hook order cycle loads in some order",
    file: "packages/core/src/hook-order.ts",
    find: '    if (sorted._tag === "Cycle")\n',
    replace: "    if (false)\n",
    catcher: { test: order, title: "when before and after form a cycle" },
  },
  {
    id: "HookOrders lists context handlers by plugin id instead of the order core runs them",
    file: "packages/core/src/hook-orders.ts",
    find: "    context: started.context.map(({ owner }) => owner),",
    replace: "    context: started.context.map(({ owner }) => owner).toSorted(),",
    catcher: { test: orders, title: reported },
  },
  {
    id: "HookOrders drops the rule of each action.call handler",
    file: "packages/core/src/hook-orders.ts",
    find: "({ owner, rule }) => ({ plugin: owner, rule })",
    replace:
      '({ owner }) => ({ plugin: owner, rule: { _tag: "Exists" as const, target: "/action" } })',
    catcher: { test: orders, title: reported },
  },
  {
    id: "HookOrders reports handlers in registration order",
    file: "packages/core/src/load.ts",
    find: "    const started = yield* startup.started;\n",
    replace: "    const started = { ...(yield* startup.started), actionCall: [] };\n",
    catcher: { test: orders, title: reported },
  },
  {
    id: "a failing action.call handler's warning joins the call going on to the failure with so",
    file: "packages/core/src/action-call.ts",
    find: "`an action.call handler of ${registration.owner} failed; ${call.action} continues`",
    replace:
      "`an action.call handler of ${registration.owner} failed, so ${call.action} continues`",
    catcher: { test: hooks, title: "count as Continue and are logged" },
  },
];
