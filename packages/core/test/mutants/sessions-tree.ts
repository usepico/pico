const children = "packages/core/src/interrupt-children.test.ts";
const reach = "packages/core/src/stop-reach.test.ts";
const stopsBoth =
  "stops only the session it names, and with children also closes every descendant's run";
const atomic = "with children closes no run of the subtree when the write for one descendant fails";
const atOnce = "with children commits every closure of the subtree at once";
const unseen =
  "with children lets a reader on another connection see every run of the subtree open until the interrupt commits";
const reaches = "from a run reach only its session's descendants and a missing session";

export default [
  {
    id: "an interrupt with children closes only the session",
    file: "packages/core/src/runs.ts",
    find: "const sessions = options.children ? yield* store.subtree(session) : [session];",
    replace: "const sessions = [session];",
    catcher: { test: children, title: stopsBoth },
  },
  {
    id: "an interrupt without children closes the whole subtree",
    file: "packages/core/src/runs.ts",
    find: "const sessions = options.children ? yield* store.subtree(session) : [session];",
    replace: "const sessions = yield* store.subtree(session);",
    catcher: { test: children, title: stopsBoth },
  },
  {
    id: "Sessions.interrupt drops its children option",
    file: "packages/core/src/sessions.ts",
    find: "{ children: options?.children ?? false }",
    replace: "{ children: false }",
    catcher: { test: children, title: stopsBoth },
  },
  {
    id: "an interrupt with children closes each run in a transaction of its own",
    file: "packages/core/src/runs.ts",
    find: "          const closed = yield* store.transaction(\n            Effect.gen(function* () {\n              yield* reach(session);",
    replace:
      "          const closed = yield* (<A, E, R>(close: Effect.Effect<A, E, R>) => close)(\n            Effect.gen(function* () {\n              yield* reach(session);",
    also: [
      {
        find: '                yield* close(run, { _tag: "Interrupted" });',
        replace: '                yield* store.transaction(close(run, { _tag: "Interrupted" }));',
      },
    ],
    catcher: { test: children, title: atomic },
  },
  {
    id: "an interrupt with children commits the session's closure before its descendants'",
    file: "packages/core/src/runs.ts",
    find: "const sessions = options.children ? yield* store.subtree(session) : [session];",
    replace: "const sessions = [session];",
    also: [
      {
        find: "          yield* fibers.stop(yield* fibers.of((run) => closed.some((each) => sameRun(run, each))));",
        replace:
          '          if (options.children)\n            for (const target of (yield* store.subtree(session)).slice(1)) {\n              const runStart = yield* store.openRun(target);\n              if (runStart === undefined) continue;\n              const run = { session: target, runStart };\n              yield* store.transaction(close(run, { _tag: "Interrupted" }));\n              closed.push(run);\n            }\n          yield* fibers.stop(yield* fibers.of((run) => closed.some((each) => sameRun(run, each))));',
      },
    ],
    catcher: { test: children, title: atOnce },
  },
  {
    id: "an interrupt with children commits the session's closure mid-transaction and keeps the connection",
    file: "packages/core/src/runs.ts",
    find: '                yield* close(run, { _tag: "Interrupted" });',
    replace:
      '                yield* close(run, { _tag: "Interrupted" });\n                if (closed.length === 0) yield* store.recommit;',
    also: [
      {
        file: "packages/core/src/store.ts",
        find: "    transaction: <A, E, R>(effect: Effect.Effect<A, E, R>) => sql.withTransaction(effect),",
        replace:
          "    transaction: <A, E, R>(effect: Effect.Effect<A, E, R>) => sql.withTransaction(effect),\n    recommit: Effect.andThen(sql`COMMIT`, sql`BEGIN`),",
      },
    ],
    catcher: { test: children, title: atomic },
  },
  {
    id: "an interrupt with children closes leaves first and commits the first closure mid-transaction",
    file: "packages/core/src/runs.ts",
    find: "const sessions = options.children ? yield* store.subtree(session) : [session];",
    replace:
      "const sessions = options.children ? (yield* store.subtree(session)).toReversed() : [session];",
    also: [
      {
        find: '                yield* close(run, { _tag: "Interrupted" });',
        replace:
          '                yield* close(run, { _tag: "Interrupted" });\n                if (closed.length === 0) yield* store.recommit;',
      },
      {
        file: "packages/core/src/store.ts",
        find: "    transaction: <A, E, R>(effect: Effect.Effect<A, E, R>) => sql.withTransaction(effect),",
        replace:
          "    transaction: <A, E, R>(effect: Effect.Effect<A, E, R>) => sql.withTransaction(effect),\n    recommit: Effect.andThen(sql`COMMIT`, sql`BEGIN`),",
      },
    ],
    catcher: { test: children, title: unseen },
  },
  {
    id: "an interrupt with children stops only the first run it closed",
    file: "packages/core/src/runs.ts",
    find: "fibers.of((run) => closed.some((each) => sameRun(run, each)))",
    replace: "fibers.of((run) => closed[0] !== undefined && sameRun(run, closed[0]))",
    catcher: { test: children, title: atomic },
  },
  {
    id: "an interrupt skips the reach check",
    file: "packages/core/src/runs.ts",
    find: "              yield* reach(session);\n              const sessions",
    replace: "              const sessions",
    catcher: { test: reach, title: reaches },
  },
  {
    id: "an interrupt checks its reach after it commits",
    file: "packages/core/src/runs.ts",
    find: "              yield* reach(session);\n              const sessions",
    replace: "              const sessions",
    also: [
      {
        find: "          yield* fibers.stop(yield* fibers.of((run) => closed.some((each) => sameRun(run, each))));",
        replace:
          "          yield* reach(session);\n          yield* fibers.stop(yield* fibers.of((run) => closed.some((each) => sameRun(run, each))));",
      },
    ],
    catcher: { test: reach, title: reaches },
  },
  {
    id: "a delete checks its reach after it commits",
    file: "packages/core/src/runs.ts",
    find: "              yield* reach(session);\n              const deleted",
    replace: "              const deleted",
    also: [
      {
        find: "          yield* fibers.stop(targets);",
        replace: "          yield* reach(session);\n          yield* fibers.stop(targets);",
      },
    ],
    catcher: { test: reach, title: reaches },
  },
  {
    id: "a delete skips the reach check",
    file: "packages/core/src/runs.ts",
    find: "              yield* reach(session);\n              const deleted",
    replace: "              const deleted",
    catcher: { test: reach, title: reaches },
  },
  {
    id: "a run reaches every session",
    file: "packages/core/src/stop-reach.ts",
    find: "    if (caller === undefined) return;",
    replace: "    if (caller === undefined || caller !== undefined) return;",
    catcher: { test: reach, title: reaches },
  },
  {
    id: "a call from outside a run reaches no session",
    file: "packages/core/src/stop-reach.ts",
    find: "    if (caller === undefined) return;",
    replace:
      "    if (caller === undefined) return yield* new NotDescendant({ session: target, caller: target });",
    catcher: { test: reach, title: reaches },
  },
  {
    id: "a run reaching a missing session fails with NotDescendant",
    file: "packages/core/src/stop-reach.ts",
    find: "    if (lineage.length === 0) return;\n",
    replace: "",
    catcher: { test: reach, title: reaches },
  },
  {
    id: "a run reaches its ancestors instead of its descendants",
    file: "packages/core/src/stop-reach.ts",
    find: "const lineage = yield* store.lineage(target);",
    replace: "const lineage = yield* store.subtree(target);",
    catcher: { test: reach, title: reaches },
  },
  {
    id: "a lineage holds only the session it names",
    file: "packages/core/src/store.ts",
    find: "            UNION ALL\n            SELECT sessions.id, sessions.parent_id FROM sessions JOIN line ON sessions.id = line.parent\n",
    replace: "",
    catcher: { test: reach, title: reaches },
  },
  {
    id: "NotDescendant names the target as its caller",
    file: "packages/core/src/stop-reach.ts",
    find: "new NotDescendant({ session: target, caller: caller.session })",
    replace: "new NotDescendant({ session: target, caller: target })",
    catcher: { test: reach, title: reaches },
  },
  {
    id: "Sessions.interrupt turns NotDescendant into a defect",
    file: "packages/core/src/sessions.ts",
    find: '["SqlError", "SchemaError", "SessionNotFound", "CorruptEntry"]',
    replace: '["SqlError", "SchemaError", "SessionNotFound", "CorruptEntry", "NotDescendant"]',
    catcher: { test: reach, title: reaches },
  },
  {
    id: "Sessions.delete turns NotDescendant into a defect",
    file: "packages/core/src/sessions.ts",
    find: 'runs.remove(session).pipe(Effect.catchTag("SqlError", Effect.die))',
    replace:
      'runs.remove(session).pipe(Effect.catchTag(["SqlError", "NotDescendant"], Effect.die))',
    catcher: { test: reach, title: reaches },
  },
];
