const writes = "packages/core/src/closed-run-writes.test.ts";
const remove = "packages/core/src/sessions-delete.test.ts";
const selfClosed = "go through while the run is open, and once the run's own interrupt closed it";
const ignored = "by a handler that ignores the interrupt of its run's subtree";
const ended = "by work an ended run left in its plugin's scope go through";
const deleted = "by an action in the run it deletes refuses that run's later writes";
const failed = "by work a failed run left in its plugin's scope go through";
const raced = "by a handler that reached them before its run's subtree interrupt";

export default [
  {
    id: "a run's create or send checks its run outside the write's transaction",
    file: "packages/core/src/open-run.ts",
    find: "      return yield* store.transaction(\n        Effect.gen(function* () {\n          if (refusesNewWork(yield* store.runState(run))) return yield* Effect.interrupt;\n          return yield* write;\n        }),\n      );",
    replace:
      "      if (refusesNewWork(yield* store.runState(run))) return yield* Effect.interrupt;\n      return yield* store.transaction(write);",
    catcher: { test: writes, title: raced },
  },
  {
    id: "a run's create checks its run in one transaction and writes in another",
    file: "packages/core/src/sessions.ts",
    find: "live(store.createSession(session))",
    replace: "Effect.andThen(live(Effect.void), store.createSession(session))",
    catcher: { test: writes, title: raced },
  },
  {
    id: "a run's send checks its run in one transaction and writes in another",
    file: "packages/core/src/sessions.ts",
    find: "live(runs.send(session, { ...input, from }))",
    replace: "Effect.andThen(live(Effect.void), runs.send(session, { ...input, from }))",
    catcher: { test: writes, title: raced },
  },
  {
    id: "a closed run's create goes through",
    file: "packages/core/src/sessions.ts",
    find: "live(store.createSession(session))",
    replace: "store.createSession(session)",
    catcher: { test: writes, title: selfClosed },
  },
  {
    id: "a closed run's send goes through",
    file: "packages/core/src/sessions.ts",
    find: "live(runs.send(session, { ...input, from }))",
    replace: "runs.send(session, { ...input, from })",
    catcher: { test: writes, title: ignored },
  },
  {
    id: "a run that ended Done or Failed refuses new work too",
    file: "packages/core/src/open-run.ts",
    find: 'state === "Interrupted" || state === "Deleted"',
    replace: 'state !== "Open"',
    catcher: { test: writes, title: ended },
  },
  {
    id: "an interrupted run's new work goes through",
    file: "packages/core/src/open-run.ts",
    find: 'state === "Interrupted" || state === "Deleted"',
    replace: 'state === "Deleted"',
    catcher: { test: writes, title: selfClosed },
  },
  {
    id: "a deleted run's new work goes through",
    file: "packages/core/src/open-run.ts",
    find: 'state === "Interrupted" || state === "Deleted"',
    replace: 'state === "Interrupted"',
    catcher: { test: remove, title: deleted },
  },
  {
    id: "a refused create or send dies instead of interrupting its caller",
    file: "packages/core/src/open-run.ts",
    find: "return yield* Effect.interrupt;",
    replace: 'return yield* Effect.die("the run is closed");',
    catcher: { test: writes, title: selfClosed },
  },
  {
    id: "a deleted run reads as open",
    file: "packages/core/src/store.ts",
    find: '          if (start?.seq !== run.runStart) return "Deleted";\n',
    replace: "",
    catcher: { test: remove, title: deleted },
  },
  {
    id: "a run that ended Failed reads as interrupted",
    file: "packages/core/src/store.ts",
    find: "json_extract(data, '$._tag') IS 'Interrupted' AS interrupted",
    replace: "json_extract(data, '$._tag') IN ('Interrupted', 'Failed') AS interrupted",
    catcher: { test: writes, title: failed },
  },
  {
    id: "every ended run reads as interrupted",
    file: "packages/core/src/store.ts",
    find: 'return end.interrupted === 1 ? "Interrupted" : "Ended";',
    replace: 'return "Interrupted";',
    catcher: { test: writes, title: ended },
  },
  {
    id: "a run reads as open after its run-end",
    file: "packages/core/src/store.ts",
    find: '          if (end === undefined) return "Open";\n          return end.interrupted === 1 ? "Interrupted" : "Ended";',
    replace: '          return "Open";',
    catcher: { test: writes, title: selfClosed },
  },
  {
    id: "a run's state skips its own run-start",
    file: "packages/core/src/store.ts",
    find: "            AND seq >= ${run.runStart}",
    replace: "            AND seq > ${run.runStart}",
    catcher: { test: writes, title: selfClosed },
  },
  {
    id: "a run's state ignores run-ends",
    file: "packages/core/src/store.ts",
    find: "WHERE session_id = ${run.session} AND kind IN ('run-start', 'run-end')",
    replace: "WHERE session_id = ${run.session} AND kind IN ('run-start')",
    catcher: { test: writes, title: selfClosed },
  },
];
