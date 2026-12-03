const delegate = "packages/core/src/delegate.test.ts";
const ends = "packages/core/src/delegate-ends.test.ts";
const services = "packages/core/src/own-services.test.ts";
const recovery = "packages/core/src/recovery.test.ts";
const once = "runs the action once, appends one Nested row";
const guard = "is decided by action.call handlers that see root Model";
const refused = "gives invalid without any action.call handler or handler";
const together = "runs calls made together at once";
const plugin = "gives invalid without running anything or writing a row";
const parentReturns = "ends when its parent returns";
const ownTimeout = "is its own timeout when that ends first";
const fromInside = "from inside its own call still hands back its outcome";

export default [
  {
    id: "a model's call of a delegating action gets the Delegate of a plugin's call",
    file: "packages/core/src/named-call.ts",
    find: "        asked: { run, offered },\n",
    replace: "",
    catcher: { test: delegate, title: once },
  },
  {
    id: "Delegate checks the run the call answers against another run",
    file: "packages/core/src/runs.ts",
    find: "restore(callByName(state, { run, part, by }, offered))",
    replace:
      "restore(callByName(state, { run: { ...run, runStart: run.runStart + 1 }, part, by }, offered))",
    catcher: { test: delegate, title: once },
  },
  {
    id: "a delegating handler runs without its Delegate",
    file: "packages/core/src/invoke.ts",
    find: ".pipe(withOwnServices(Context.add(entry.services, Delegate, entry.delegate(request))))",
    replace: ".pipe(withOwnServices(entry.services as never))",
    catcher: { test: services, title: "sees only its own plugin services" },
  },
  {
    id: "a handler of an action that does not delegate reaches a Delegate",
    file: "packages/core/src/invoke.ts",
    find: ": entry.handler.run(input, request.call).pipe(withOwnServices(entry.services));",
    replace:
      ': entry.handler.run(input, request.call).pipe(withOwnServices(Context.add(entry.services, Delegate, Delegate.of({ call: () => Effect.die("reached") }))));',
    catcher: { test: services, title: "cannot reach Delegate, even through a cast" },
  },
  {
    id: "a delegating action is bound as one that does not delegate",
    file: "packages/core/src/plugin.ts",
    find: "          return action.delegates\n",
    replace: "          return false\n",
    catcher: { test: delegate, title: once },
  },
  {
    id: "a delegating action is registered without a way to build its Delegate",
    file: "packages/core/src/load.ts",
    find: "bound.delegates ? { ...bound, services, delegate } : { ...bound, services },",
    replace: "{ ...bound, services } as never,",
    catcher: { test: delegate, title: once },
  },
  {
    id: "Delegate offers actions that delegate",
    file: "packages/core/src/delegate.ts",
    find: "const nestable = offered.filter(({ name }) => state.registry.get(name)?.delegates !== true);",
    replace: "const nestable = offered;",
    catcher: { test: delegate, title: refused },
  },
  {
    id: "Delegate offers every registered action",
    file: "packages/core/src/delegate.ts",
    find: "const chosen = offeredEntry(state.registry, action, nestable);",
    replace:
      'const chosen = offeredEntry(state.registry, action, [...state.registry.keys()].map((name) => ({ name, description: "", input: {}, expose: "eager" as const })));',
    catcher: { test: delegate, title: refused },
  },
  {
    id: "a delegated call is made by a client",
    file: "packages/core/src/delegate.ts",
    find: "          by: outer.by,\n          root: outer.root,\n",
    replace: '          by: { _tag: "Client" },\n          root: { _tag: "Client" },\n',
    catcher: { test: delegate, title: guard },
  },
  {
    id: "a delegated call has no parent",
    file: "packages/core/src/delegate.ts",
    find: "          parent: outer.id,\n        };",
    replace: "        };",
    catcher: { test: delegate, title: once },
  },
  {
    id: "a delegated call has no session",
    file: "packages/core/src/delegate.ts",
    find: "          session: outer.session,\n",
    replace: "          session: undefined,\n",
    catcher: { test: delegate, title: once },
  },
  {
    id: "a delegated call ignores its caller's timeout",
    file: "packages/core/src/delegate.ts",
    find: "invoke(chosen.success, actionCall, { call, link, input, options })",
    replace: "invoke(chosen.success, actionCall, { call, link, input, options: undefined })",
    catcher: { test: ends, title: ownTimeout },
  },
  {
    id: "delegated calls share one child id",
    file: "packages/core/src/call-chain.ts",
    find: "id: CallId.make(`${parent.id}/${++parent.children}`),",
    replace: "id: CallId.make(`${parent.id}/${parent.children + 1}`),",
    catcher: { test: delegate, title: together },
  },
  {
    id: "a delegated call outlives its parent",
    file: "packages/core/src/delegate.ts",
    find: "restore(linked(link, action, attempt(link, action, input, options)))",
    replace: "restore(attempt(link, action, input, options))",
    catcher: { test: ends, title: parentReturns },
  },
  {
    id: "a delegated call cut off by its parent writes a row",
    file: "packages/core/src/delegate.ts",
    find: "      cutOff(outcome)\n        ? Effect.void\n",
    replace: "      false\n        ? Effect.void\n",
    catcher: { test: ends, title: parentReturns },
  },
  {
    id: "a delegated call runs in a closed run",
    file: "packages/core/src/delegate.ts",
    find: "        yield* open(run);\n",
    replace: "",
    catcher: { test: ends, title: fromInside },
  },
  {
    id: "a delegated call's row skips the run's write check",
    file: "packages/core/src/delegate.ts",
    find: "        : guarded(\n            run,\n",
    replace:
      "        : ((_run: unknown, write: Effect.Effect<unknown, unknown>) => write)(\n            run,\n",
    catcher: { test: ends, title: fromInside },
  },
  {
    id: "a refused row fails the delegating handler",
    file: "packages/core/src/delegate.ts",
    find: '            Effect.catchTag("RunClosed", () => Effect.void),\n',
    replace: "",
    catcher: { test: ends, title: fromInside },
  },
  {
    id: "a delegated call's row is written interruptibly",
    file: "packages/core/src/delegate.ts",
    find: "Effect.uninterruptibleMask((restore) =>\n            restore(linked(",
    replace: "((restore: <A>(effect: A) => A) =>\n            restore(linked(",
    also: [
      {
        find: "              Effect.tap((outcome) => record(link, action, input, outcome)),\n            ),\n          );",
        replace:
          "              Effect.tap((outcome) => record(link, action, input, outcome)),\n            ))((effect) => effect);",
      },
    ],
    catcher: { test: ends, title: "still writes the row of a call that returned" },
  },
  {
    id: "Delegate hands back the text without the action's render",
    file: "packages/core/src/delegate.ts",
    find: "          return yield* answer(action, outcome);",
    replace: "          return yield* answer(undefined, outcome);",
    catcher: { test: delegate, title: once },
  },
  {
    id: "Delegate passes on input that is not JSON",
    file: "packages/core/src/delegate.ts",
    find: "          if (!isJson(input)) return",
    replace: "          if (false) return",
    catcher: { test: delegate, title: refused },
  },
  {
    id: "Delegate passes on an empty action name",
    file: "packages/core/src/delegate.ts",
    find: "          if (!isActionName(action)) return",
    replace: "          if (false) return",
    catcher: { test: delegate, title: refused },
  },
  {
    id: "Delegate runs calls for a call a plugin made",
    file: "packages/core/src/delegate.ts",
    find: '      ? Delegate.of({ call: () => refused("Delegate needs a call the model made") })\n      : forModel(call, link, asked);',
    replace:
      "      ? forModel(call, link, { run: { session: call.session as never, runStart: 0 as never }, offered: [] })\n      : forModel(call, link, asked);",
    catcher: { test: delegate, title: plugin },
  },
  {
    id: "a Nested row becomes a result message",
    file: "packages/core/src/core-apply.ts",
    find: '      return entry.data._tag === "Direct"\n        ? answered(built, lastSeq, entry.data, text)',
    replace:
      '      return true\n        ? answered(built, lastSeq, { _tag: "Direct", call: entry.data.call, outcome: entry.data.outcome }, text)',
    catcher: { test: delegate, title: once },
  },
  {
    id: "a Nested row is not progress",
    file: "packages/core/src/core-apply.ts",
    find: '        : Effect.succeed({ ...built, lastSeq, stalls: 0 });\n    case "resume":',
    replace: '        : Effect.succeed({ ...built, lastSeq });\n    case "resume":',
    catcher: { test: recovery, title: "counts a Nested row as progress" },
  },
];
