const runs = "packages/core/src/runs.test.ts";
const interrupt = "packages/core/src/interrupt.test.ts";
const remove = "packages/core/src/sessions-delete.test.ts";
const recovery = "packages/core/src/recovery.test.ts";
const sessionsSend = "packages/core/src/sessions-send.test.ts";
const pico = "packages/core/src/pico-db.test.ts";
const closesFirst = "closes the run before it waits for the run's fiber";
const selfCall = "called by an action in the run it targets returns";
const stall = "counts each resume toward the stall cap";

export default [
  {
    id: "a run's write skips the open-run check",
    file: "packages/core/src/open-run.ts",
    find: "if ((yield* store.openRun(run.session)) !== run.runStart) return yield* new RunClosed(run);",
    replace: "if (false) return yield* new RunClosed(run);",
    catcher: { test: interrupt, title: selfCall },
  },
  {
    id: "a run's write passes while any run of its session is open",
    file: "packages/core/src/open-run.ts",
    find: "(yield* store.openRun(run.session)) !== run.runStart",
    replace: "(yield* store.openRun(run.session)) === undefined",
    catcher: {
      test: remove,
      title: "by an action in the run it deletes refuses that run's later writes",
    },
  },
  {
    id: "a model-result skips the open-run check",
    file: "packages/core/src/runs.ts",
    find: '              const entry = yield* guarded(\n                run,\n                store.append(session, "model-result", {',
    replace:
      '              const entry = yield* Effect.andThen(\n                Effect.void,\n                store.append(session, "model-result", {',
    catcher: { test: interrupt, title: "by the provider ends the run Interrupted and drops" },
  },
  {
    id: "end skips the open-run check",
    file: "packages/core/src/runs.ts",
    find: "    const end = (run: RunRef, runEnd: RunEnd) =>\n      guarded(\n        run,",
    replace:
      "    const end = (run: RunRef, runEnd: RunEnd) =>\n      ((_run: RunRef, write: Effect.Effect<void, unknown>) => store.transaction(write))(\n        run,",
    catcher: { test: interrupt, title: "called by a context hook of the run it targets" },
  },
  {
    id: "a refused write ends the run Failed",
    file: "packages/core/src/runs.ts",
    find: "            (cause) => !closedOnly(cause),",
    replace: "            () => true,",
    catcher: { test: interrupt, title: selfCall },
  },
  {
    id: "a refused write logs an error",
    file: "packages/core/src/runs.ts",
    find: 'Effect.logDebug("the run stops: it is closed in pico.db")',
    replace: 'Effect.logError("the run stops: it is closed in pico.db")',
    catcher: { test: interrupt, title: selfCall },
  },
  {
    id: "an interrupt waits for the run's fiber before it closes the run",
    file: "packages/core/src/runs.ts",
    find: "        Effect.gen(function* () {\n          const closed = yield* store.transaction(",
    replace:
      "        Effect.gen(function* () {\n          yield* fibers.stop(yield* fibers.of((run) => run.session === session));\n          const closed = yield* store.transaction(",
    catcher: { test: interrupt, title: closesFirst },
  },
  {
    id: "an interrupt writes no run-end",
    file: "packages/core/src/runs.ts",
    find: '              yield* close(run, { _tag: "Interrupted" });',
    replace: "              yield* Effect.void;",
    catcher: { test: interrupt, title: "closes a run open in pico.db that has no fiber" },
  },
  {
    id: "an interrupt ends the run Done",
    file: "packages/core/src/runs.ts",
    find: 'yield* close(run, { _tag: "Interrupted" });',
    replace: 'yield* close(run, { _tag: "Done" });',
    catcher: { test: interrupt, title: closesFirst },
  },
  {
    id: "an interrupt of a session with no open run dies",
    file: "packages/core/src/runs.ts",
    find: "                if (runStart === undefined) continue;",
    replace: '                if (runStart === undefined) return yield* Effect.die("no open run");',
    catcher: { test: interrupt, title: "or a session with no open run, do nothing" },
  },
  {
    id: "Sessions.interrupt does nothing",
    file: "packages/core/src/sessions.ts",
    find: `      interrupt: (session, options) =>
        runs
          .interrupt(session, { children: options?.children ?? false })
          .pipe(
            Effect.catchTag(
              ["SqlError", "SchemaError", "SessionNotFound", "CorruptEntry"],
              Effect.die,
            ),
          ),
`,
    replace: "      interrupt: () => Effect.void,\n",
    catcher: { test: interrupt, title: closesFirst },
  },
  {
    id: "a delete leaves the deleted sessions' runs going",
    file: "packages/core/src/runs.ts",
    find: "          yield* fibers.stop(targets);\n",
    replace: "",
    catcher: { test: remove, title: "returns once its run's fiber exits" },
  },
  {
    id: "an interrupt or a delete returns before the run's fiber exits",
    file: "packages/core/src/run-fibers.ts",
    find: "        yield* Effect.interruptible(Fiber.awaitAll(targets));\n",
    replace: "",
    catcher: { test: interrupt, title: closesFirst },
  },
  {
    id: "an interrupt or a delete never interrupts the run's fiber",
    file: "packages/core/src/run-fibers.ts",
    find: "        yield* Effect.sync(() => targets.forEach((fiber) => fiber.interruptUnsafe()));\n",
    replace: "",
    catcher: { test: remove, title: "stops the open run and waits for it" },
  },
  {
    id: "the wait for a run's fiber is uninterruptible",
    file: "packages/core/src/run-fibers.ts",
    find: "Effect.interruptible(Fiber.awaitAll(targets))",
    replace: "Fiber.awaitAll(targets)",
    catcher: {
      test: interrupt,
      title: "called by a run on its child returns while the child's run waits",
    },
  },
  {
    id: "a call waits for the run it is part of",
    file: "packages/core/src/run-fibers.ts",
    find: "affected(run) && (own === undefined || !sameRun(own, run)) ? [fiber] : []",
    replace: "affected(run) ? [fiber] : []",
    catcher: { test: interrupt, title: selfCall },
  },
  {
    id: "a call skips every run of the session it is part of",
    file: "packages/core/src/run-fibers.ts",
    find: "!sameRun(own, run)",
    replace: "own.session !== run.session",
    catcher: { test: remove, title: "stops the open run and waits for it" },
  },
  {
    id: "a run started while the layer closes fails its send",
    file: "packages/core/src/run-fibers.ts",
    find: "Effect.asVoid(Effect.exit(FiberMap.run(fibers, run, effect, { startImmediately: false })))",
    replace: "Effect.asVoid(FiberMap.run(fibers, run, effect, { startImmediately: false }))",
    catcher: { test: recovery, title: "keeps an input a plugin sends while the layer closes" },
  },
  {
    id: "afterStartup work keeps the run it was registered from",
    file: "packages/core/src/lifecycle.ts",
    find: "        Effect.provideService(CurrentRun, undefined),\n",
    replace: "",
    catcher: { test: interrupt, title: "called by afterStartup work" },
  },
  {
    id: "recovery runs before the setups",
    file: "packages/core/src/load.ts",
    find: "    yield* runs.recovery;\n",
    replace: "",
    also: [
      {
        find: "    for (const plugin of order) {",
        replace: "    yield* runs.recovery;\n    for (const plugin of order) {",
      },
    ],
    catcher: { test: recovery, title: "starts after every setup returned" },
  },
  {
    id: "recovery resumes one session at a time",
    file: "packages/core/src/runs.ts",
    find: "          yield* fibers.start(run, lifetime(run, resumeRun));",
    replace: "          yield* fibers.start(run, one.withPermits(1)(lifetime(run, resumeRun)));",
    also: [
      {
        find: "    const recovery = store.transaction(",
        replace:
          "    const one = yield* Semaphore.make(1);\n    const recovery = store.transaction(",
      },
      {
        find: 'import * as Option from "effect/Option";',
        replace:
          'import * as Option from "effect/Option";\nimport * as Semaphore from "effect/Semaphore";',
      },
    ],
    catcher: { test: recovery, title: "resumes the sessions concurrently" },
  },
  {
    id: "recovery finds no session",
    file: "packages/core/src/store.ts",
    find: "`SELECT id FROM sessions`",
    replace: "`SELECT id FROM sessions WHERE 0`",
    catcher: { test: recovery, title: "calls the model when the run has no model-result" },
  },
  {
    id: "the open run is the last run-start or run-end, whichever it is",
    file: "packages/core/src/store.ts",
    find: '(last?.kind === "run-start" ? last.seq : undefined)',
    replace: "last?.seq",
    catcher: { test: sessionsSend, title: "sent once the run-end is in the transcript" },
  },
  {
    id: "a resumed run reads model-results of earlier runs",
    file: "packages/core/src/store.ts",
    find: "WHERE session_id = ${session} AND seq > ${runStart} AND kind = 'model-result'",
    replace: "WHERE session_id = ${session} AND kind = 'model-result'",
    catcher: { test: recovery, title: "calls the model when the run has no model-result" },
  },
  {
    id: "the run-mark index covers every entry",
    file: "packages/core/src/migrations/0001-transcript.ts",
    find: "\n  WHERE kind IN ('run-start', 'run-end')`",
    replace: "`",
    catcher: { test: pico, title: "a new file holds the schema of design section 6" },
  },
  {
    id: "resume has no row schema",
    file: "packages/core/src/rows.ts",
    find: "  resume: cases.resume.fields.data,\n",
    replace: "",
    catcher: { typecheck: "packages/core" },
  },
  {
    id: "a resume is not a stall",
    file: "packages/core/src/core-apply.ts",
    find: 'case "resume":\n      return Effect.succeed({ ...built, lastSeq, stalls: built.stalls + 1 });',
    replace: 'case "resume":\n      return Effect.succeed({ ...built, lastSeq });',
    catcher: { test: recovery, title: stall },
  },
  {
    id: "recovery ignores the stall cap",
    file: "packages/core/src/recovery.ts",
    find: '      if (stalled !== undefined) return { _tag: "Failed", error: stalled.error } satisfies RunEnd;\n',
    replace: "",
    catcher: { test: recovery, title: stall },
  },
  {
    id: "the stall cap lets a fifth resume go on",
    file: "packages/core/src/retry.ts",
    find: "stalls >= stallCap ? stalled : undefined",
    replace: "stalls > stallCap ? stalled : undefined",
    catcher: { test: recovery, title: stall },
  },
  {
    id: "recovery reruns a command that is not replaySafe",
    file: "packages/core/src/recovery.ts",
    find: '(action.kind === "query" || action.replaySafe)',
    replace: "true",
    catcher: { test: recovery, title: "when that is a command not replaySafe" },
  },
  {
    id: "recovery reruns no replaySafe command",
    file: "packages/core/src/recovery.ts",
    find: '(action.kind === "query" || action.replaySafe)',
    replace: '(action.kind === "query")',
    catcher: { test: recovery, title: "when that is a replaySafe command" },
  },
  {
    id: "recovery reruns a call whose plugin is off",
    file: "packages/core/src/recovery.ts",
    find: 'action !== undefined && (action.kind === "query" || action.replaySafe)',
    replace: 'action === undefined || action.kind === "query" || action.replaySafe',
    catcher: { test: recovery, title: "when the plugin that defines it is off" },
  },
  {
    id: "recovery calls the model after a Reply without calls",
    file: "packages/core/src/recovery.ts",
    find: '      if (callsOf(reply.data).length === 0) return { _tag: "Done" } satisfies RunEnd;\n',
    replace: "",
    catcher: { test: recovery, title: "ends Done without a model call" },
  },
  {
    id: "recovery tells the model the run ended rather than that pico restarted",
    file: "packages/core/src/recovery.ts",
    find: '"pico restarted while this ran; it may or may not have taken effect"',
    replace: '"the run ended before this call\'s result was written"',
    catcher: { test: recovery, title: "when that is a command not replaySafe" },
  },
  {
    id: "recovery skips the calls after the first",
    file: "packages/core/src/recovery.ts",
    find: "      for (const part of later) yield* answer(run, part, by, context.actions);\n",
    replace: "",
    catcher: { test: recovery, title: "when that is a query" },
  },
  {
    id: "closing the layer ends an open run Interrupted",
    file: "packages/core/src/runs.ts",
    find: "        Effect.provideService(CurrentRun, run),\n",
    replace:
      '        Effect.onInterrupt(() => Effect.ignore(end(run, { _tag: "Interrupted" }))),\n        Effect.provideService(CurrentRun, run),\n',
    catcher: {
      test: "packages/core/src/runs.test.ts",
      title: "interrupts a call still running and writes nothing for it",
    },
  },
  {
    id: "a delete stops the runs of its sessions it finds after its commit",
    file: "packages/core/src/runs.ts",
    find: "              return yield* fibers.of((run) => deleted.has(run.session));\n            }),\n          );\n          yield* fibers.stop(targets);\n",
    replace:
      "              return deleted;\n            }),\n          );\n          yield* fibers.stop(yield* fibers.of((run) => targets.has(run.session)));\n",
    catcher: { test: remove, title: "raced by a send to a child made again with its id" },
  },
  {
    id: "a delete evicts after its commit",
    file: "packages/core/src/runs.ts",
    find: "              yield* cache.evict([...deleted]);\n              return yield* fibers.of((run) => deleted.has(run.session));\n            }),\n          );\n",
    replace:
      "              return { deleted, fibers: yield* fibers.of((run) => deleted.has(run.session)) };\n            }),\n          );\n          yield* cache.evict([...targets.deleted]);\n",
    also: [
      {
        find: "          yield* fibers.stop(targets);\n",
        replace: "          yield* fibers.stop(targets.fibers);\n",
      },
    ],
    catcher: { test: remove, title: "raced by a send to a child made again with its id" },
  },
  {
    id: "recovery scans outside a transaction",
    file: "packages/core/src/runs.ts",
    find: "    const recovery = store.transaction(",
    replace: "    const recovery = (<A, E, R>(scan: Effect.Effect<A, E, R>) => scan)(",
    catcher: { test: recovery, title: "resumes only the runs open when it started" },
  },
  {
    id: "a run calls an action after its run closed",
    file: "packages/core/src/runs.ts",
    find: "      Effect.andThen(\n        open(run),\n        callByName(",
    replace: "      Effect.andThen(\n        Effect.void,\n        callByName(",
    catcher: {
      test: interrupt,
      title: "as it applies a Reply ends the run Interrupted before any",
    },
  },
  {
    id: "a run calls the model after its run closed",
    file: "packages/core/src/runs.ts",
    find: "              yield* open(run);\n",
    replace: "",
    catcher: {
      test: interrupt,
      title: "as it applies the run-start ends the run Interrupted before",
    },
  },
  {
    id: "a run loads its session before it checks its run is open",
    file: "packages/core/src/runs.ts",
    find: "        while (true) {\n          yield* open(run);\n",
    replace: "        while (true) {\n",
    catcher: {
      test: sessionsSend,
      title: "whose commit fails keeps no input, its run loads no session",
    },
  },
  {
    id: "a run whose run-start an interrupted send rolled back loads its session before it checks its run is open",
    file: "packages/core/src/runs.ts",
    find: "        while (true) {\n          yield* open(run);\n",
    replace: "        while (true) {\n",
    catcher: {
      test: sessionsSend,
      title:
        "interrupted at any step loads the session and calls the model only for an input it kept",
    },
  },
  {
    id: "end writes its interrupted results and run-end outside a transaction",
    file: "packages/core/src/runs.ts",
    find: "    const end = (run: RunRef, runEnd: RunEnd) =>\n      guarded(\n        run,",
    replace:
      "    const end = (run: RunRef, runEnd: RunEnd) =>\n      (<A, E>(run: RunRef, write: Effect.Effect<A, E>) => Effect.andThen(open(run), write))(\n        run,",
    catcher: {
      test: "packages/core/src/runs.test.ts",
      title: "and whose run-end fails to write keeps none of the interrupted results",
    },
  },
  {
    id: "an interrupt writes its interrupted results and run-end outside a transaction",
    file: "packages/core/src/runs.ts",
    find: "          const closed = yield* store.transaction(\n            Effect.gen(function* () {\n              yield* reach(session);",
    replace:
      "          const closed = yield* (<A, E, R>(close: Effect.Effect<A, E, R>) => close)(\n            Effect.gen(function* () {\n              yield* reach(session);",
    catcher: {
      test: interrupt,
      title: "whose run-end fails to write keeps none of its interrupted results",
    },
  },
  {
    id: "a run fiber is keyed by identity, so a second send that reuses a rolled-back run-start keeps the first send's fiber",
    file: "packages/core/src/run-fibers.ts",
    find: "FiberMap.run(fibers, run, effect, { startImmediately: false })",
    replace:
      "FiberMap.run(fibers, Equal.byReference({ ...run }), effect, { startImmediately: false })",
    also: [
      {
        find: 'import * as Effect from "effect/Effect";',
        replace: 'import * as Effect from "effect/Effect";\nimport * as Equal from "effect/Equal";',
      },
    ],
    catcher: { test: sessionsSend, title: "whose commit fails while a second send waits" },
  },
  {
    id: "a run closed in pico.db says why before it stops",
    file: "packages/core/src/runs.ts",
    find: '"the run stops: it is closed in pico.db"',
    replace: '"the run is closed in pico.db, so it stops"',
    catcher: { test: sessionsSend, title: "interrupted at any step loads the session" },
  },
  {
    id: "a run that could not end joins the row it leaves open to the failure with so",
    file: "packages/core/src/runs.ts",
    find: '"the run could not end; it stays open in pico.db until an interrupt closes it or recovery resumes it"',
    replace:
      '"the run could not end, so it stays open in pico.db until an interrupt closes it or recovery resumes it"',
    catcher: { test: runs, title: "commits its run-end with the next run's run-start" },
  },
];
