const runs = "packages/core/src/runs.test.ts";
const handlerExit = "packages/core/src/handler-exit.test.ts";
const sessionsSend = "packages/core/src/sessions-send.test.ts";
const replyCalls = "packages/core/src/reply-calls.test.ts";
const retry = "packages/core/src/retry.test.ts";
const providers = "packages/core/src/providers.test.ts";
const conversion = "packages/core/src/core-apply.test.ts";
const recovery = "packages/core/src/recovery.test.ts";

export default [
  {
    id: "a run without a model calls a provider anyway",
    file: "packages/core/src/runs.ts",
    find: '              if (!hasModel(context)) return ended("no model selected");\n',
    replace: "",
    catcher: { test: providers, title: "ends Failed with no model selected" },
  },
  {
    id: "an unknown provider is a defect",
    file: "packages/core/src/runs.ts",
    find: "return ended(`no provider named ${context.model.provider} is registered`);",
    replace: "return yield* Effect.die(`no provider named ${context.model.provider}`);",
    catcher: { test: providers, title: "ends Failed naming the provider" },
  },
  {
    id: "seen is the newest message, not the newest entry applied",
    file: "packages/core/src/runs.ts",
    find: "            seen: sent.lastSeq,\n",
    replace: "            seen: context.messages.at(-1)?.seq ?? sent.lastSeq,\n",
    catcher: { test: conversion, title: "while the model generates comes after that reply" },
  },
  {
    id: "a model call's seen is the reply's own seq",
    file: "packages/core/src/runs.ts",
    find: 'const by: Caller = { _tag: "Model", reply: entry.seq, seen: sent.lastSeq };',
    replace: 'const by: Caller = { _tag: "Model", reply: entry.seq, seen: entry.seq };',
    catcher: { test: replyCalls, title: "runs with by and root Model" },
  },
  {
    id: "changed compares the whole Context",
    file: "packages/core/src/runs.ts",
    find: "changed(before.context, applied.context)",
    replace: "before.context !== applied.context",
    catcher: { test: retry, title: "counts only model, system, actions and messages" },
  },
  {
    id: "changed compares against the Context that was sent",
    file: "packages/core/src/runs.ts",
    find: "changed(before.context, applied.context)",
    replace: "changed(context, applied.context)",
    catcher: { test: retry, title: "ends the run Failed though an input arrived during the call" },
  },
  {
    id: "a model-result applies before the inputs that arrived during its call",
    file: "packages/core/src/session-cache.ts",
    find: "const before = yield* Effect.reduce(due.slice(0, -1), () => built, apply);",
    replace: "const before = built;",
    catcher: { test: retry, title: "sees the inputs that arrived during the call" },
  },
  {
    id: "a model-result applies twice",
    file: "packages/core/src/session-cache.ts",
    find: "Effect.reduce(due.slice(0, -1), () => built, apply)",
    replace: "Effect.reduce(due, () => built, apply)",
    catcher: {
      test: retry,
      title: "ends the run Failed at the fifth Error since the last progress",
    },
  },
  {
    id: "a model call counts an input committed after its result as its change",
    file: "packages/core/src/session-cache.ts",
    find: "through === undefined ? unapplied : unapplied.filter(({ seq }) => seq <= through)",
    replace: "unapplied",
    catcher: {
      test: retry,
      title: "ends the run Failed though an input landed right after its result",
    },
  },
  {
    id: "changed ignores the messages",
    file: "packages/core/src/runs.ts",
    find: "  sent.actions !== applied.actions ||\n  sent.messages !== applied.messages;",
    replace: "  sent.actions !== applied.actions;",
    catcher: { test: retry, title: "retries at once with the changed Context" },
  },
  {
    id: "a Transient retry does not wait",
    file: "packages/core/src/runs.ts",
    find: '            if (retry._tag === "After") yield* Effect.sleep(retry.delay);\n',
    replace: "",
    catcher: { test: retry, title: "retries after its after, in milliseconds" },
  },
  {
    id: "a returned call's result is written interruptibly",
    file: "packages/core/src/invoke.ts",
    find: "const concluded = <E>(link: Link, write: Write<E>, ending: Effect.Effect<Outcome>) =>\n  Effect.uninterruptible(",
    replace:
      "const concluded = <E>(link: Link, write: Write<E>, ending: Effect.Effect<Outcome>) =>\n  Effect.interruptible(",
    catcher: { test: runs, title: "while a returned call's result is written still writes it" },
  },
  {
    id: "end leaves unanswered calls without a result",
    file: "packages/core/src/runs.ts",
    find: "        for (const part of unansweredCalls(tail))",
    replace: "        for (const part of [] as ReadonlyArray<CallPart>)",
    catcher: { test: runs, title: "ends through end" },
  },
  {
    id: "end starts no run for a waiting input",
    file: "packages/core/src/runs.ts",
    find: "          if (!hasWaitingInput(run.runStart, yield* store.runMarks(run.session, run.runStart)))\n",
    replace: "          if (true)\n",
    catcher: {
      test: sessionsSend,
      title: "starts the next run for an input that arrives while a run ends",
    },
  },
  {
    id: "an error inside the loop leaves the run without a run-end",
    file: "packages/core/src/runs.ts",
    find: "          Effect.catchCauseIf(\n            (cause) => !closedOnly(cause),",
    replace: "          Effect.tapCauseIf(\n            (cause) => !closedOnly(cause),",
    catcher: { test: runs, title: "ends Failed when the provider's result does not encode" },
  },
  {
    id: "the core logs no error when a run stops on one",
    file: "packages/core/src/runs.ts",
    find: 'Effect.logError("the run stopped on an error", cause)',
    replace: 'Effect.logDebug("the run stopped on an error", cause)',
    catcher: { test: runs, title: "ends Failed when the provider's result does not encode" },
  },
  {
    id: "a duplicate input starts a run",
    file: "packages/core/src/runs.ts",
    find: "if (sent.duplicate || (yield* store.openRun(session)) !== undefined) return sent.seq;",
    replace: "if ((yield* store.openRun(session)) !== undefined) return sent.seq;",
    catcher: { test: sessionsSend, title: "returns its first seq and starts no run" },
  },
  {
    id: "send ignores the open run in pico.db",
    file: "packages/core/src/runs.ts",
    find: "if (sent.duplicate || (yield* store.openRun(session)) !== undefined) return sent.seq;",
    replace: "if (sent.duplicate) return sent.seq;",
    catcher: { test: sessionsSend, title: "whose run an earlier layer left open" },
  },
  {
    id: "the open-run check reads the session's first run-start or run-end",
    file: "packages/core/src/store.ts",
    find: "kind IN ('run-start', 'run-end')\n          ORDER BY seq DESC LIMIT 1\n",
    replace: "kind IN ('run-start', 'run-end')\n          ORDER BY seq LIMIT 1\n",
    catcher: { test: sessionsSend, title: "sent once the run-end is in the transcript" },
  },
  {
    id: "the open-run check ignores run-end",
    file: "packages/core/src/store.ts",
    find: "WHERE session_id = ${session} AND kind IN ('run-start', 'run-end')",
    replace: "WHERE session_id = ${session} AND kind IN ('run-start')",
    catcher: { test: sessionsSend, title: "sent once the run-end is in the transcript" },
  },
  {
    id: "the waiting-input check reads no model-result",
    file: "packages/core/src/store.ts",
    find: "AND seq > ${after} AND kind = 'model-result'",
    replace: "AND seq > ${after} AND kind = 'no-such-kind'",
    catcher: { test: conversion, title: "starts no second run" },
  },
  {
    id: "the waiting-input check reads the first model-result's seen",
    file: "packages/core/src/store.ts",
    find: "seq > ${after} AND kind = 'model-result'\n          ORDER BY seq DESC LIMIT 1\n",
    replace: "seq > ${after} AND kind = 'model-result'\n          ORDER BY seq LIMIT 1\n",
    catcher: { test: conversion, title: "starts no second run" },
  },
  {
    id: "end reads seen through json_extract on every model-result",
    file: "packages/core/src/store.ts",
    find: `          SELECT data FROM entries
          WHERE session_id = \${session} AND seq > \${after} AND kind = 'model-result'
          ORDER BY seq DESC LIMIT 1`,
    replace: `          SELECT json_object('seen', json_extract(data, '$.seen')) AS data FROM entries
          WHERE session_id = \${session} AND seq > \${after} AND kind = 'model-result'
          ORDER BY json_extract(data, '$.seen') DESC LIMIT 1`,
    catcher: { test: runs, title: "nest 2000 levels deep" },
  },
  {
    id: "end writes its run-end apart from the next run-start",
    file: "packages/core/src/runs.ts",
    find: "      guarded(\n        run,\n        Effect.gen(function* () {\n          yield* close(run, runEnd);",
    replace:
      "      Effect.andThen(\n        guarded(run, close(run, runEnd)),\n        Effect.gen(function* () {",
    catcher: { test: runs, title: "commits its run-end with the next run's run-start" },
  },
  {
    id: "end reads the waiting input before its transaction",
    file: "packages/core/src/runs.ts",
    find: "      guarded(\n        run,\n        Effect.gen(function* () {\n          yield* close(run, runEnd);\n          if (!hasWaitingInput(run.runStart, yield* store.runMarks(run.session, run.runStart)))",
    replace:
      "      Effect.flatMap(store.runMarks(run.session, run.runStart), (marks) => guarded(\n        run,\n        Effect.gen(function* () {\n          yield* close(run, runEnd);\n          if (!hasWaitingInput(run.runStart, marks))",
    also: [
      {
        find: "          yield* startRun({ session: run.session, runStart: next.seq });\n        }),\n      );",
        replace:
          "          yield* startRun({ session: run.session, runStart: next.seq });\n        }),\n      ));",
      },
    ],
    catcher: {
      test: sessionsSend,
      title: "starts the next run for an input that arrives while a run ends",
    },
  },
  {
    id: "send reads the open run before its transaction",
    file: "packages/core/src/runs.ts",
    find: "      store.transaction(\n        Effect.gen(function* () {\n          const sent = yield* store.send(session, input);\n          if (sent.duplicate || (yield* store.openRun(session)) !== undefined) return sent.seq;",
    replace:
      "      Effect.flatMap(store.openRun(session), (open) => store.transaction(\n        Effect.gen(function* () {\n          const sent = yield* store.send(session, input);\n          if (sent.duplicate || open !== undefined) return sent.seq;",
    also: [
      {
        find: "          return sent.seq;\n        }),\n      );",
        replace: "          return sent.seq;\n        }),\n      ));",
      },
    ],
    catcher: { test: sessionsSend, title: "wakes one run for two inputs sent at once" },
  },
  {
    id: "a run fiber keeps its sender's services",
    file: "packages/core/src/runs.ts",
    find: "        (effect) => Effect.updateContext<void, never, never, never>(effect, () => core),\n",
    replace: "",
    catcher: { test: runs, title: "starts a call chain of its own" },
  },
  {
    id: "end fills answered calls again",
    file: "packages/core/src/run-entries.ts",
    find: "  return callsOf(reply.data).filter((call) => !answered.has(call.id));",
    replace: "  return callsOf(reply.data).filter(() => true);",
    catcher: { test: runs, title: "ends through end" },
  },
  {
    id: "an input the last model call saw is still waiting",
    file: "packages/core/src/run-entries.ts",
    find: "      mark.seq > (seen ?? runStart) &&\n",
    replace: "",
    catcher: { test: conversion, title: "starts no second run" },
  },
  {
    id: "the stall cap is 6",
    file: "packages/core/src/retry.ts",
    find: "const stallCap = 5;",
    replace: "const stallCap = 6;",
    catcher: { test: retry, title: "ends the run Failed at the fifth Error" },
  },
  {
    id: "the fifth Transient Error waits before it ends the run",
    file: "packages/core/src/retry.ts",
    find: "  if (stalls >= stallCap) return stalled;\n  return {",
    replace: "  return {",
    catcher: { test: retry, title: "ends the run Failed at the fifth Error" },
  },
  {
    id: "a changed retry ignores the stall cap",
    file: "packages/core/src/retry.ts",
    find: 'if (changed) return stalls >= stallCap ? stalled : { _tag: "Now" };',
    replace: 'if (changed) return { _tag: "Now" };',
    catcher: { test: retry, title: "still stops at the stall cap" },
  },
  {
    id: "a changed non-Transient Error ends the run",
    file: "packages/core/src/retry.ts",
    find: 'if (changed) return stalls >= stallCap ? stalled : { _tag: "Now" };',
    replace: 'if (changed && error._tag === "Transient") return { _tag: "Now" };',
    catcher: { test: retry, title: "retries at once with the changed Context" },
  },
  {
    id: "a Transient Error ends the run",
    file: "packages/core/src/retry.ts",
    find: 'if (error._tag !== "Transient") return { _tag: "Stop", error: error.message };',
    replace: 'return { _tag: "Stop", error: error.message };',
    catcher: { test: retry, title: "retries after its after, in milliseconds" },
  },
  {
    id: "the backoff starts at 1 second",
    file: "packages/core/src/retry.ts",
    find: "Duration.seconds(2 * 2 ** (stalls - 1))",
    replace: "Duration.seconds(2 ** (stalls - 1))",
    catcher: { test: retry, title: "without after retries after 2 seconds" },
  },
  {
    id: "the backoff does not double",
    file: "packages/core/src/retry.ts",
    find: "Duration.seconds(2 * 2 ** (stalls - 1))",
    replace: "Duration.seconds(2)",
    catcher: { test: retry, title: "without after retries after 2 seconds" },
  },
  {
    id: "after counts seconds",
    file: "packages/core/src/retry.ts",
    find: ": Duration.millis(error.after),",
    replace: ": Duration.seconds(error.after),",
    catcher: { test: retry, title: "retries after its after, in milliseconds" },
  },
  {
    id: "a name not offered to the model still runs",
    file: "packages/core/src/named-call.ts",
    find: "  if (!offered.some((spec) => spec.name === action))\n",
    replace: "  if (false)\n",
    catcher: { test: replyCalls, title: "gets invalid when it names an unknown action" },
  },
  {
    id: "a model call's root is the plugin that defines the action",
    file: "packages/core/src/named-call.ts",
    find: "const call: Call = { id: part.id, action: part.action, session: run.session, by, root: by };",
    replace:
      'const call: Call = { id: part.id, action: part.action, session: run.session, by, root: { _tag: "Plugin", id: chosen.success.action.plugin } };',
    catcher: { test: replyCalls, title: "runs with by and root Model" },
  },
  {
    id: "a model call skips the action.call handlers",
    file: "packages/core/src/named-call.ts",
    find: "        chosen.success,\n        actionCall,\n",
    replace: "        chosen.success,\n        [],\n",
    catcher: { test: replyCalls, title: "is decided by them, and they see root Model" },
  },
  {
    id: "two plugins may register one provider name",
    file: "packages/core/src/providers.ts",
    find: "  return claim === undefined\n",
    replace: "  return true\n",
    catcher: { test: providers, title: "ends the load with a defect when two plugins" },
  },
  {
    id: "a provider name's defect names the plugins in reverse",
    file: "packages/core/src/providers.ts",
    find: "is registered by both ${first} and ${second}`",
    replace: "is registered by both ${second} and ${first}`",
    catcher: { test: providers, title: "ends the load with a defect when two plugins" },
  },
  {
    id: "a provider runs with the run's services",
    file: "packages/core/src/providers.ts",
    find: "    withOwnServices(registration.services),\n",
    replace: "",
    catcher: { test: providers, title: "runs with the services of the plugin that registered it" },
  },
  {
    id: "a provider that dies stops the run",
    file: "packages/core/src/providers.ts",
    find: "      const message = Cause.hasInterruptsOnly(cause)\n",
    replace:
      "      if (Cause.hasDies(cause)) return Effect.failCause(cause);\n      const message = Cause.hasInterruptsOnly(cause)\n",

    catcher: { test: providers, title: "that dies gives an Error Rejected entry" },
  },
  {
    id: "a provider name's defect leaves out the provider",
    file: "packages/core/src/providers.ts",
    find: "`the provider ${provider} is registered by both",
    replace: "`the provider is registered by both",
    catcher: { test: providers, title: "ends the load with a defect when two plugins" },
  },
  {
    id: "a HookOrder reason names only action.call",
    file: "packages/core/src/plugin-statuses.ts",
    find: 'readonly hook: "action.call" | "context";',
    replace: 'readonly hook: "action.call";',
    catcher: { typecheck: "packages/core" },
  },
  {
    id: "a model call starts deeper than the chain allows",
    file: "packages/core/src/call-chain.ts",
    find: "    depth: 1,\n    parent: undefined,",
    replace: "    depth: 17,\n    parent: undefined,",
    catcher: { test: replyCalls, title: "runs with by and root Model" },
  },
  {
    id: "a handler can reach Providers",
    file: "packages/core/src/load.ts",
    find: "        sessionsFor(store, plugin.id, runs),\n",
    replace:
      "        sessionsFor(store, plugin.id, runs),\n        providersFor(plugin.id, startup.register.provider, () => services),\n",
    catcher: { test: providers, title: "has no Providers service" },
  },
  {
    id: "setup cannot reach Providers at runtime",
    file: "packages/core/src/load.ts",
    find: "        providersFor(plugin.id, startup.register.provider, () => services),\n",
    replace: "",
    catcher: { test: providers, title: "gets the model calls whose Context names it" },
  },
  {
    id: "an action handler has no render",
    file: "packages/core/src/plugin.ts",
    find: "  readonly render?: (output: unknown) => string;\n",
    replace: "",
    catcher: { typecheck: "packages/core" },
  },
  {
    id: "a run-end is written with the model-result schema",
    file: "packages/core/src/rows.ts",
    find: '  "run-end": cases["run-end"].fields.data,',
    replace: '  "run-end": cases["model-result"].fields.data,',
    catcher: { test: providers, title: "ends Failed with no model selected" },
  },
  {
    id: "a provider that interrupts itself stops the run",
    file: "packages/core/src/providers.ts",
    find: "      const message = Cause.hasInterruptsOnly(cause)\n",
    replace:
      "      if (Cause.hasInterruptsOnly(cause)) return Effect.failCause(cause);\n      const message = Cause.hasInterruptsOnly(cause)\n",
    catcher: { test: providers, title: "that interrupts itself gives an Error Rejected entry" },
  },
  {
    id: "an interrupted provider's Error carries no message of its own",
    file: "packages/core/src/providers.ts",
    find: "      const message = Cause.hasInterruptsOnly(cause)\n",
    replace: "      const message = false\n",
    catcher: { test: providers, title: "that interrupts itself gives an Error Rejected entry" },
  },
  {
    id: "a model-called handler that interrupts itself stops the run",
    file: "packages/core/src/invoke.ts",
    find: "Cause.hasInterruptsOnly(cause) ? Effect.succeed(interrupted(call)) : died(call, entry, cause),",
    replace: "Cause.hasInterruptsOnly(cause) ? Effect.failCause(cause) : died(call, entry, cause),",
    catcher: {
      test: replyCalls,
      title: "whose handler interrupts itself gets an interrupted result",
    },
  },
  {
    id: "an input commits without its run-start",
    file: "packages/core/src/runs.ts",
    find: "    const send = (session: SessionId, input: Input) =>\n      store.transaction(",
    replace: "    const send = (session: SessionId, input: Input) =>\n      Effect.suspend(() =>",
    catcher: { test: sessionsSend, title: "whose run-start fails to write keeps no input" },
  },
  {
    id: "a run fiber outlives the core layer",
    file: "packages/core/src/run-fibers.ts",
    find: "FiberMap.run(fibers, run, effect, { startImmediately: false })",
    replace: "Effect.forkDetach(effect, { startImmediately: false })",
    catcher: { test: runs, title: "interrupts a call still running and writes nothing for it" },
  },
  {
    id: "a stop drops the result of a handler that already returned",
    file: "packages/core/src/call-chain.ts",
    find: 'Effect.flatMap(claim(link, "stopped"), (stopped) =>',
    replace: "Effect.flatMap(Effect.succeed(true), (stopped) =>",
    catcher: {
      test: handlerExit,
      title: "writes the result of a call whose handler returns after the close began",
    },
  },
  {
    id: "a returned call's output is encoded on its caller's fiber",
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
      test: handlerExit,
      title:
        "writes the result of a call whose output encoding opens an interruptible region as the close begins",
    },
  },
  {
    id: "a replayed call's output is encoded on its caller's fiber",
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
      test: recovery,
      title:
        "writes the result of a query it reruns once, though the close begins as that query's output encoding opens an interruptible region",
    },
  },
  {
    id: "a stop reaches a call between its handler's end and its result",
    file: "packages/core/src/invoke.ts",
    find: "  return Effect.uninterruptibleMask((restore) =>\n",
    replace:
      "  return ((body: (restore: <B>(effect: B) => B) => Effect.Effect<Outcome, E>) =>\n    body((effect) => effect))((restore) =>\n",
    catcher: {
      test: handlerExit,
      title: "writes the result of a call whose handler returns after the close began",
    },
  },
  {
    id: "a call ends when its handler's fiber exits, after the fibers it forked",
    file: "packages/core/src/call-chain.ts",
    find: '            claim(link, "ended").pipe(\n',
    replace: "            Effect.void.pipe(\n",
    also: [
      {
        find: "const exit = Deferred.await(end);",
        replace: 'const exit = Effect.tap(Fiber.await(fiber), () => claim(link, "ended"));',
      },
    ],
    catcher: {
      test: handlerExit,
      title: "writes the result of a call whose handler returned while a fiber it forked cleans up",
    },
  },
  {
    id: "a stop while a timed-out handler cleans up still writes its timeout",
    file: "packages/core/src/call-chain.ts",
    find: "unlessStopped(Fiber.interrupt(fiber), Effect.void)",
    replace: "Fiber.interrupt(fiber)",
    catcher: {
      test: handlerExit,
      title: "writes nothing for a timed-out call the close stops while its handler cleans up",
    },
  },
  {
    id: "a call stopped while its action.call handlers decide gets an interrupted result",
    file: "packages/core/src/invoke.ts",
    find: "? Effect.as(restore(Effect.void), interrupted(call))",
    replace: "? Effect.succeed(interrupted(call))",
    catcher: {
      test: handlerExit,
      title: "writes nothing for a call the close stops while its action.call handlers decide",
    },
  },
  {
    id: "a model call's result skips the run's write check",
    file: "packages/core/src/runs.ts",
    find: "        callByName(state, { run, part, by }, offered, (outcome) =>\n          guarded(\n",
    replace:
      "        callByName(state, { run, part, by }, offered, (outcome) =>\n          ((_run: unknown, write: Effect.Effect<unknown, unknown>) => write)(\n",
    catcher: { test: handlerExit, title: "has only the result the interrupt leaves" },
  },
  {
    id: "a provider's defect becomes text through String",
    file: "packages/core/src/providers.ts",
    find: "        : defectMessage(Cause.squash(cause));\n",
    replace: "        : String(Cause.squash(cause));\n",
    catcher: { test: providers, title: "that dies with an object with no prototype gives" },
  },
  {
    id: "a provider's failure is logged with a logger that may throw",
    file: "packages/core/src/providers.ts",
    find: "      return logFailure(\n        `the provider ${registration.name} returned no result`,\n        cause,\n        message,\n      ).pipe(\n",
    replace:
      "      return Effect.logError(`the provider ${registration.name} returned no result`, cause).pipe(\n",
    catcher: {
      test: providers,
      title: "that dies with an Error whose message getter throws gives",
    },
  },
];
