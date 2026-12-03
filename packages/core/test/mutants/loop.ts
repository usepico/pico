const runs = "packages/core/src/runs.test.ts";
const sessionsSend = "packages/core/src/sessions-send.test.ts";
const replyCalls = "packages/core/src/reply-calls.test.ts";
const retry = "packages/core/src/retry.test.ts";
const providers = "packages/core/src/providers.test.ts";
const conversion = "packages/core/src/core-apply.test.ts";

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
    file: "packages/core/src/runs.ts",
    find: `            yield* Effect.uninterruptibleMask((restore) =>
              restore(callByName(state, { session, part, by }, context.actions)).pipe(`,
    replace: `            yield* ((restore: <A>(effect: A) => A) =>
              restore(callByName(state, { session, part, by }, context.actions)).pipe(`,
    also: [
      {
        find: `                    outcome,
                  }),
                ),
              ),
            );`,
        replace: `                    outcome,
                  }),
                ),
              ))((effect) => effect);`,
      },
    ],
    catcher: { test: runs, title: "while a returned call's result is written still writes it" },
  },
  {
    id: "end leaves unanswered calls without a result",
    file: "packages/core/src/runs.ts",
    find: "        for (const call of unansweredCalls(yield* store.read(session, { after: runStart })))",
    replace: "        for (const call of [])",
    catcher: { test: runs, title: "ends through end" },
  },
  {
    id: "end starts no run for a waiting input",
    file: "packages/core/src/runs.ts",
    find: "            if (hasWaitingInput(runStart, yield* store.runMarks(session, runStart)))",
    replace: "            if (false)",
    catcher: {
      test: sessionsSend,
      title: "starts the next run for an input that arrives while a run ends",
    },
  },
  {
    id: "an error inside the loop leaves the run without a run-end",
    file: "packages/core/src/runs.ts",
    find: `            Effect.catchCause((cause) =>
              Effect.logError("the run stopped on an error", cause)`,
    replace: `            Effect.tapCause((cause) =>
              Effect.logError("the run stopped on an error", cause)`,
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
    find: "if (sent.duplicate || (yield* store.hasOpenRun(session)))",
    replace: "if (yield* store.hasOpenRun(session))",
    catcher: { test: sessionsSend, title: "returns its first seq and starts no run" },
  },
  {
    id: "send ignores the open run in pico.db",
    file: "packages/core/src/runs.ts",
    find: "if (sent.duplicate || (yield* store.hasOpenRun(session)))",
    replace: "if (sent.duplicate)",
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
    find: "kind IN ('run-start', 'run-end')",
    replace: "kind IN ('run-start')",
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
    find: "kind = 'model-result'\n          ORDER BY seq DESC LIMIT 1\n",
    replace: "kind = 'model-result'\n          ORDER BY seq LIMIT 1\n",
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
    find: "        return yield* store.transaction(\n",
    replace: "        return yield* Effect.suspend(() =>\n",
    catcher: { test: runs, title: "commits its run-end with the next run's run-start" },
  },
  {
    id: "end reads the waiting input before its transaction",
    file: "packages/core/src/runs.ts",
    find: `        return yield* store.transaction(
          Effect.gen(function* () {
            yield* store.append(session, "run-end", runEnd);
            if (hasWaitingInput(runStart, yield* store.runMarks(session, runStart)))`,
    replace: `        const waiting = hasWaitingInput(runStart, yield* store.runMarks(session, runStart));
        return yield* store.transaction(
          Effect.gen(function* () {
            yield* store.append(session, "run-end", runEnd);
            if (waiting)`,
    catcher: {
      test: sessionsSend,
      title: "starts the next run for an input that arrives while a run ends",
    },
  },
  {
    id: "send reads the open run before its transaction",
    file: "packages/core/src/runs.ts",
    find: `          const { seq, runStart } = yield* store.transaction(
            Effect.gen(function* () {
              const sent = yield* store.send(session, input);
              if (sent.duplicate || (yield* store.hasOpenRun(session)))`,
    replace: `          const open = yield* store.hasOpenRun(session);
          const { seq, runStart } = yield* store.transaction(
            Effect.gen(function* () {
              const sent = yield* store.send(session, input);
              if (sent.duplicate || open)`,
    catcher: { test: sessionsSend, title: "wakes one run for two inputs sent at once" },
  },
  {
    id: "a run fiber keeps its sender's services",
    file: "packages/core/src/runs.ts",
    find: "Effect.updateContext<void, never, never, never>(runsOf(session, runStart), () => core),",
    replace: "runsOf(session, runStart),",
    catcher: { test: runs, title: "starts a call chain of its own" },
  },
  {
    id: "end fills the calls of the first Reply",
    file: "packages/core/src/run-entries.ts",
    find: "  const at = entries.findLastIndex(",
    replace: "  const at = entries.findIndex(",
    catcher: { test: runs, title: "ends through end" },
  },
  {
    id: "end fills answered calls again",
    file: "packages/core/src/run-entries.ts",
    find: "    .filter((call) => !answered.has(call));",
    replace: "    .filter(() => true);",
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
    find: "    if (!offered.some((spec) => spec.name === part.action))\n",
    replace: "    if (false)\n",
    catcher: { test: replyCalls, title: "gets invalid when it names an unknown action" },
  },
  {
    id: "a model call's root is the plugin that defines the action",
    file: "packages/core/src/named-call.ts",
    find: "const call: Call = { id: part.id, action: part.action, session, by, root: by };",
    replace:
      'const call: Call = { id: part.id, action: part.action, session, by, root: { _tag: "Plugin", id: entry.action.plugin } };',
    catcher: { test: replyCalls, title: "runs with by and root Model" },
  },
  {
    id: "a model call skips the action.call handlers",
    file: "packages/core/src/named-call.ts",
    find: "invoke(entry, actionCall, { call, link, input: part.input, options: undefined }),",
    replace: "invoke(entry, [], { call, link, input: part.input, options: undefined }),",
    catcher: { test: replyCalls, title: "is decided by them, and they see root Model" },
  },
  {
    id: "two plugins may register one provider name",
    file: "packages/core/src/providers.ts",
    find: "      if (first !== undefined)\n",
    replace: "      if (false)\n",
    catcher: { test: providers, title: "fails the load with DuplicateProvider" },
  },
  {
    id: "DuplicateProvider names the plugins in reverse",
    file: "packages/core/src/providers.ts",
    find: "plugins: [first.owner, registration.owner],",
    replace: "plugins: [registration.owner, first.owner],",
    catcher: { test: providers, title: "fails the load with DuplicateProvider" },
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
    find: "      const defect = Cause.squash(cause);\n      return Effect.logError(",
    replace:
      "      if (Cause.hasDies(cause)) return Effect.failCause(cause);\n      const defect = Cause.squash(cause);\n      return Effect.logError(",

    catcher: { test: providers, title: "that dies gives an Error Rejected entry" },
  },
  {
    id: "DuplicateProvider has no message of its own",
    file: "packages/core/src/load-failed.ts",
    find: "return `the provider ${this.provider} is registered by both ${this.plugins[0]} and ${this.plugins[1]}`;",
    replace: 'return "DuplicateProvider";',
    catcher: { test: providers, title: "fails the load with DuplicateProvider" },
  },
  {
    id: "HookOrder names only action.call",
    file: "packages/core/src/load-failed.ts",
    find: 'hook: Schema.Literals(["action.call", "context"]),',
    replace: 'hook: Schema.Literal("action.call"),',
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
    find: "      const defect = Cause.squash(cause);\n      return Effect.logError(",
    replace:
      "      if (Cause.hasInterruptsOnly(cause)) return Effect.failCause(cause);\n      const defect = Cause.squash(cause);\n      return Effect.logError(",
    catcher: { test: providers, title: "that interrupts itself gives an Error Rejected entry" },
  },
  {
    id: "an interrupted provider's Error carries no message of its own",
    file: "packages/core/src/providers.ts",
    find: "            message: Cause.hasInterruptsOnly(cause)\n",
    replace: "            message: false\n",
    catcher: { test: providers, title: "that interrupts itself gives an Error Rejected entry" },
  },
  {
    id: "a model-called handler that interrupts itself stops the run",
    file: "packages/core/src/invoke.ts",
    find: `      if (Cause.hasInterruptsOnly(cause))
        return Effect.succeed(failure("interrupted", \`\${call.action} was interrupted\`));`,
    replace: "      if (Cause.hasInterruptsOnly(cause)) return Effect.failCause(cause);",
    catcher: {
      test: replyCalls,
      title: "whose handler interrupts itself gets an interrupted result",
    },
  },
  {
    id: "an interrupted send can leave its input without a run",
    file: "packages/core/src/runs.ts",
    find: "      Effect.uninterruptible(\n        Effect.gen(function* () {\n          const { seq",
    replace:
      "      Effect.interruptible(\n        Effect.gen(function* () {\n          const { seq",
    catcher: {
      test: sessionsSend,
      title: "interrupted at any step writes its input only with a run",
    },
  },
  {
    id: "an interrupt can land between a run-start and its run",
    file: "packages/core/src/runs.ts",
    find: "          if (runStart === undefined) return seq;\n",
    replace:
      "          if (runStart === undefined) return seq;\n          yield* Effect.interruptible(Effect.void);\n",
    catcher: {
      test: sessionsSend,
      title: "interrupted at any step writes its input only with a run",
    },
  },
  {
    id: "an input commits without its run-start",
    file: "packages/core/src/runs.ts",
    find: "const { seq, runStart } = yield* store.transaction(",
    replace: "const { seq, runStart } = yield* Effect.suspend(() =>",
    catcher: { test: sessionsSend, title: "whose run-start fails to write keeps no input" },
  },
  {
    id: "a run fiber outlives the core layer",
    file: "packages/core/src/runs.ts",
    find: "          yield* FiberSet.run(fibers, { startImmediately: false })(",
    replace: "          yield* Effect.forkDetach({ startImmediately: false })(",
    catcher: { test: runs, title: "interrupts a call still running and writes nothing for it" },
  },
];
