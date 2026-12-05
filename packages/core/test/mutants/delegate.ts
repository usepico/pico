const delegate = "packages/core/src/delegate.test.ts";
const ends = "packages/core/src/delegate-ends.test.ts";
const input = "packages/core/src/delegate-input.test.ts";
const cleanupCalls = "packages/core/src/cleanup-calls.test.ts";
const handlerExit = "packages/core/src/handler-exit.test.ts";
const detached = "packages/core/src/detached-calls.test.ts";
const stillEncoding =
  "writes the row of each delegated call whose output is still encoding, after their parent returned";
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
const parentEnds = "in a fiber of its own ends at its parent's";
const unlimited = "under a parent declared with no time limit is bounded only by its own timeout";
const kept = "records the input it was given, though the caller and the action change";
const plainInput = "reads input once as plain JSON";
const cleanup = "calls actions as the call's children under root Model";
const forkedCleanup =
  "keeps its result, written once a fiber the handler forked has cleaned up past the timeout";
const tidying = "is cut off by its parent, interrupted and without a row";
const encoding = "ends when its parent's handler returns, before the parent's output is encoded";
const parity = "packages/core/src/named-call.test.ts";
const sameText = "gives the same outcome and text from code as a tool call";
const replyCalls = "packages/core/src/reply-calls.test.ts";
const closest = "naming an unknown action gets up to three offered names closest to it";

export default [
  {
    id: "a model's call of a delegating action gets the Delegate of a plugin's call",
    file: "packages/core/src/named-call.ts",
    find: ", asked: { run, offered } }",
    replace: " }",
    catcher: { test: delegate, title: once },
  },
  {
    id: "Delegate checks the run the call answers against another run",
    file: "packages/core/src/runs.ts",
    find: "callByName(state, { run, part, by }, offered, (outcome) =>",
    replace:
      "callByName(state, { run: { ...run, runStart: run.runStart + 1 }, part, by }, offered, (outcome) =>",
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
    find: "invoke(chosen.success, actionCall, { call, link, input, options }, write)",
    replace: "invoke(chosen.success, actionCall, { call, link, input, options: undefined }, write)",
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
    find: "linked(\n            link,\n            action,\n            attempt(link, action, given, options, record(link, action, recorded)),\n            () => parent.cutOff,\n          )",
    replace: "attempt(link, action, given, options, record(link, action, recorded))",
    catcher: { test: ends, title: parentReturns },
  },
  {
    id: "a call's timeout ends its children only after its handler's cleanup",
    file: "packages/core/src/call-chain.ts",
    find: ": Effect.andThen(cutOff, unlessStopped(Fiber.interrupt(fiber), Effect.void)),",
    replace: ": unlessStopped(Fiber.interrupt(fiber), Effect.void),",
    catcher: { test: ends, title: `${parentEnds} timeout` },
  },
  {
    id: "an interrupted call ends its children only after its handler's cleanup",
    file: "packages/core/src/call-chain.ts",
    find: "                    ? cutOff.pipe(\n                        Effect.andThen(Fiber.interrupt(fiber)),",
    replace:
      "                    ? Effect.void.pipe(\n                        Effect.andThen(Fiber.interrupt(fiber)),",
    catcher: { test: ends, title: `${parentEnds} interrupt` },
  },
  {
    id: "a timed-out handler is left running",
    file: "packages/core/src/call-chain.ts",
    find: ": Effect.andThen(cutOff, unlessStopped(Fiber.interrupt(fiber), Effect.void)),",
    replace: ": cutOff,",
    catcher: { test: ends, title: `${parentEnds} timeout` },
  },
  {
    id: "a call's handler runs in its caller's fiber under a plain timeout",
    file: "packages/core/src/invoke.ts",
    find: "running(entry, request, decoded.success).pipe(\n        timeLimited(link, timeout, restore),\n      );",
    replace:
      "restore(\n        Effect.timeoutOption(Effect.exit(running(entry, request, decoded.success)), timeout),\n      );",
    catcher: { test: ends, title: `${parentEnds} timeout` },
  },
  {
    id: "a call declared with no time limit gets the default timeout",
    file: "packages/core/src/invoke.ts",
    find: "timeLimited(link, timeout, restore)",
    replace: "timeLimited(link, Duration.isFinite(timeout) ? timeout : actionTimeout, restore)",
    catcher: { test: ends, title: unlimited },
  },
  {
    id: "a delegated call whose handler interrupts itself writes a row",
    file: "packages/core/src/delegate.ts",
    find: "        cutOff(outcome)\n          ? Effect.void\n",
    replace: "        false\n          ? Effect.void\n",
    catcher: { test: handlerExit, title: "hands back interrupted and writes no row" },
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
    find: "          : guarded(\n              run,\n",
    replace:
      "          : ((_run: unknown, write: Effect.Effect<unknown, unknown>) => write)(\n              run,\n",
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
    file: "packages/core/src/invoke.ts",
    find: "const concluded = <E>(link: Link, write: Write<E>, ending: Effect.Effect<Outcome>) =>\n  Effect.uninterruptible(",
    replace:
      "const concluded = <E>(link: Link, write: Write<E>, ending: Effect.Effect<Outcome>) =>\n  Effect.interruptible(",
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
    find: "          if (Result.isFailure(copied) || !isJson(copied.success))\n",
    replace: "          if (false)\n",
    catcher: { test: delegate, title: refused },
  },
  {
    id: "a Nested row records the caller's object",
    file: "packages/core/src/delegate.ts",
    find: "record(link, action, recorded))",
    replace: "record(link, action, input as never))",
    catcher: { test: input, title: kept },
  },
  {
    id: "a delegated call runs with the caller's object",
    file: "packages/core/src/delegate.ts",
    find: "          const given = structuredClone(recorded);",
    replace: "          const given = input;",
    catcher: { test: input, title: kept },
  },
  {
    id: "a delegated call runs with the object its row records",
    file: "packages/core/src/delegate.ts",
    find: "          const given = structuredClone(recorded);",
    replace: "          const given = recorded;",
    catcher: { test: input, title: kept },
  },
  {
    id: "Delegate clones the object it was given",
    file: "packages/core/src/delegate.ts",
    find: "          const copied = Result.try(() => plainCopy(input));",
    replace: "          const copied = Result.try(() => structuredClone(input));",
    catcher: { test: input, title: plainInput },
  },
  {
    id: "input that throws when read fails the delegating action",
    file: "packages/core/src/delegate.ts",
    find: "          const copied = Result.try(() => plainCopy(input));",
    replace: "          const copied = Result.succeed(plainCopy(input));",
    catcher: { test: input, title: plainInput },
  },
  {
    id: "a call's timeout or interrupt ends it for the calls its cleanup makes",
    file: "packages/core/src/call-chain.ts",
    find: "    const cutOff = Deferred.succeed(link.cutOff, undefined);",
    replace:
      "    const cutOff = Effect.andThen(\n      Deferred.succeed(link.cutOff, undefined),\n      Deferred.succeed(link.returned, undefined),\n    );",
    catcher: { test: cleanupCalls, title: cleanup },
  },
  {
    id: "a call's timeout races its handler's fiber, past the handler's end",
    file: "packages/core/src/call-chain.ts",
    find: "const exit = Deferred.await(end);",
    replace: "const exit = Fiber.await(fiber);",
    catcher: { test: cleanupCalls, title: forkedCleanup },
  },
  {
    id: "a call goes on before the fibers its handler forked are cleaned up",
    file: "packages/core/src/call-chain.ts",
    find: "                ? Fiber.await(fiber)\n",
    replace: "                ? Effect.void\n",
    catcher: { test: cleanupCalls, title: forkedCleanup },
  },
  {
    id: "a plugin's calls end when their parent is cut off",
    file: "packages/core/src/call-chain.ts",
    find: "  endsWith: (parent: Link) => Deferred.Deferred<void> = (parent) => parent.returned,",
    replace: "  endsWith: (parent: Link) => Deferred.Deferred<void> = (parent) => parent.cutOff,",
    catcher: { test: cleanupCalls, title: cleanup },
  },
  {
    id: "a delegated call ends only when its parent returns",
    file: "packages/core/src/delegate.ts",
    find: "            () => parent.cutOff,\n",
    replace: "            () => parent.returned,\n",
    catcher: { test: ends, title: `${parentEnds} timeout` },
  },
  {
    id: "a call that returns never cuts off its delegated calls",
    file: "packages/core/src/call-chain.ts",
    find: "              Effect.andThen(cutOff),\n              Effect.andThen(Deferred.succeed(end, exit)),\n",
    replace: "              Effect.andThen(Deferred.succeed(end, exit)),\n",
    catcher: { test: handlerExit, title: encoding },
  },
  {
    id: "a parent's end spares a child whose own timeout already fired",
    file: "packages/core/src/call-chain.ts",
    find: "          Deferred.await(endsWith(parent)).pipe(\n",
    replace:
      "          Deferred.await(endsWith(parent)).pipe(\n            Effect.andThen(Effect.suspend(() => (Deferred.isDoneUnsafe(link.cutOff) ? Effect.never : Effect.void))),\n",
    catcher: { test: handlerExit, title: tidying },
  },
  {
    id: "a call's children outlive its handler until its fiber exits",
    file: "packages/core/src/call-chain.ts",
    find: "              Effect.andThen(cutOff),\n              Effect.andThen(Deferred.succeed(end, exit)),\n",
    replace: "              Effect.andThen(Deferred.succeed(end, exit)),\n",
    also: [
      {
        find: "Effect.ensuring(Deferred.succeed(link.returned, undefined)),",
        replace:
          "Effect.ensuring(Effect.andThen(cutOff, Deferred.succeed(link.returned, undefined))),",
      },
    ],
    catcher: {
      test: ends,
      title: "ends when its parent's handler ends, before the parent's fiber exits",
    },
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
    id: "a delegating action named from code is said not to be offered",
    file: "packages/core/src/delegate.ts",
    find: "`${action} cannot be called from inside another call: it calls actions by name itself; call the action you want by its own name`",
    replace: "`${action} was not offered to the model`",
    catcher: { test: delegate, title: refused },
  },
  {
    id: "Delegate skips the action.call handlers",
    file: "packages/core/src/delegate.ts",
    find: "return yield* invoke(chosen.success, actionCall, { call, link, input, options }, write);",
    replace: "return yield* invoke(chosen.success, [], { call, link, input, options }, write);",
    catcher: { test: parity, title: sameText },
  },
  {
    id: "Delegate answers an unknown name without the closest offered names",
    file: "packages/core/src/delegate.ts",
    find: "const chosen = offeredEntry(state.registry, action, nestable);",
    replace:
      'const chosen = state.registry.has(action) ? offeredEntry(state.registry, action, nestable) : Result.fail(failure("invalid", `unknown action ${action}`));',
    catcher: { test: parity, title: sameText },
  },
  {
    id: "an unknown name gets no closest offered names",
    file: "packages/core/src/named-call.ts",
    find: '          : `unknown action ${action}; closest offered: ${closest.join(", ")}`,',
    replace: "          : `unknown action ${action}`,",
    catcher: { test: replyCalls, title: closest },
  },
  {
    id: "closest names compare whole names only",
    file: "packages/core/src/closest-names.ts",
    find: "    ...tailsOf(guess).flatMap((wanted) =>\n      tailsOf(partsOf(name)).map(",
    replace:
      '    ...[{ text: guess.join("_"), dropped: 0 }].flatMap((wanted) =>\n      [{ text: partsOf(name).join("_"), dropped: 0 }].map(',
    catcher: { test: replyCalls, title: closest },
  },
  {
    id: "closest names split on underscores only",
    file: "packages/core/src/closest-names.ts",
    find: "    .split(/[^a-z0-9]+/u)",
    replace: "    .split(/_/u)",
    catcher: { test: replyCalls, title: closest },
  },
  {
    id: "closest names are not ranked by distance",
    file: "packages/core/src/closest-names.ts",
    find: "    .toSorted((a, b) => a.far - b.far || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))",
    replace: "    .toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))",
    catcher: { test: replyCalls, title: closest },
  },
  {
    id: "closest names are four",
    file: "packages/core/src/closest-names.ts",
    find: "const limit = 3;",
    replace: "const limit = 4;",
    catcher: { test: replyCalls, title: closest },
  },
  {
    id: "closest names have no length limit",
    file: "packages/core/src/closest-names.ts",
    find: "  if (length > longest) return [];\n",
    replace: "",
    catcher: { test: replyCalls, title: closest },
  },
  {
    id: "closest names stop short of 128 characters",
    file: "packages/core/src/closest-names.ts",
    find: "  if (length > longest) return [];",
    replace: "  if (length >= longest) return [];",
    catcher: { test: replyCalls, title: closest },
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
  {
    id: "a handler's exit does not decide its call",
    file: "packages/core/src/call-chain.ts",
    find: '            claim(link, "ended").pipe(\n',
    replace: "            Effect.void.pipe(\n",
    catcher: {
      test: handlerExit,
      title:
        "writes the rows of a delegated call and its parent whose handlers return after the close began",
    },
  },
  {
    id: "a parent's end cuts off a child whose handler already returned",
    file: "packages/core/src/call-chain.ts",
    find: '            Effect.andThen(claim(link, "stopped")),\n',
    replace: "            Effect.as(true),\n",
    catcher: { test: handlerExit, title: "hands back the outcome its row records" },
  },
  {
    id: "a delegated call's output is encoded on its caller's fiber",
    file: "packages/core/src/invoke.ts",
    find: "      Effect.forkChild(\n        Effect.flatMap(ending, (outcome) =>",
    replace: "      Effect.exit(\n        Effect.flatMap(ending, (outcome) =>",
    also: [
      {
        find: "        { startImmediately: true },\n      ),\n      Fiber.join,",
        replace: "      ),\n      (exit) => exit,",
      },
    ],
    catcher: {
      test: ends,
      title:
        "still writes the row of a call whose output encoding opens an interruptible region as the close begins",
    },
  },
  {
    id: "the core layer's close does not wait for calls whose handler ended",
    file: "packages/core/src/load.ts",
    find: "    yield* Effect.addFinalizer(() => concluding.drained);\n",
    replace: "",
    catcher: { test: detached, title: stillEncoding },
  },
  {
    id: "the core layer's close waits for calls whose handler ended before it stops the runs",
    file: "packages/core/src/load.ts",
    find: "    yield* Effect.addFinalizer(() => concluding.drained);\n    const runs = yield* makeRuns(store, state);\n",
    replace:
      "    const runs = yield* makeRuns(store, state);\n    yield* Effect.addFinalizer(() => concluding.drained);\n",
    catcher: {
      test: detached,
      title: "stops that run before it waits for a call whose output encoding waits on that stop",
    },
  },
  {
    id: "the close waits only until one call whose handler ended is written",
    file: "packages/core/src/concluding.ts",
    find: "      if (calls === 0) idle.openUnsafe();",
    replace: "      idle.openUnsafe();",
    catcher: { test: detached, title: stillEncoding },
  },
  {
    id: "a call counts toward the close only once core starts concluding it",
    file: "packages/core/src/call-chain.ts",
    find: '(won && fate === "ended" ? link.concluding.begin : Effect.void)',
    replace: "Effect.void",
    also: [
      {
        file: "packages/core/src/invoke.ts",
        find: "        Effect.flatMap(ending, (outcome) =>\n",
        replace:
          "        Effect.flatMap(Effect.andThen(link.concluding.begin, ending), (outcome) =>\n",
      },
    ],
    catcher: {
      test: detached,
      title:
        "writes the row of a delegated call whose handler returned while a fiber it forked cleans up",
    },
  },
  {
    id: "a delegating action named from code says why before what it refuses",
    file: "packages/core/src/delegate.ts",
    find: "`${action} cannot be called from inside another call: it calls actions by name itself; call the action you want by its own name`",
    replace:
      "`${action} calls actions by name itself, so it cannot be called from inside another call; call the action you want by its own name`",
    catcher: { test: delegate, title: refused },
  },
];
