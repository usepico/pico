const delivery = "packages/core/src/transcript-tail.test.ts";
const commits = "packages/core/src/tail-commits.test.ts";
const unmasked = `      Effect.flatMap(FiberSet.run(reads, effect), (read) =>
        Effect.onInterrupt(Fiber.join(read), () => Fiber.interrupt(read)),
      ),`;
const whileOpen = `      Effect.uninterruptibleMask((restore) =>
        Effect.flatMap(FiberSet.run(reads, effect), (read) =>
          Effect.onInterrupt(restore(Fiber.join(read)), () => Fiber.interrupt(read)),
        ),
      ),`;

export default [
  {
    id: "a tail registers its wake-up only after its first read came back empty",
    file: "packages/core/src/transcript.ts",
    find: "      const wakeUp = yield* store.wakeUp(session);\n",
    replace: `      const scope = yield* Scope.Scope;
      const wakeUp = yield* Effect.cached(
        Effect.andThen(Effect.yieldNow, Scope.provide(store.wakeUp(session), scope)),
      );
`,
    also: [
      {
        find: "if (entries.length === 0) yield* Queue.take(wakeUp);",
        replace: "if (entries.length === 0) yield* Queue.take(yield* wakeUp);",
      },
      {
        find: 'import * as Queue from "effect/Queue";',
        replace: 'import * as Queue from "effect/Queue";\nimport * as Scope from "effect/Scope";',
      },
    ],
    catcher: {
      test: delivery,
      title: "gives a tail that has read every row the one row sent next",
    },
  },
  {
    id: "a tail waits for a wake-up after every page, not only after an empty one",
    file: "packages/core/src/transcript.ts",
    find: "if (entries.length === 0) yield* Queue.take(wakeUp);",
    replace: "yield* Queue.take(wakeUp);",
    catcher: { test: delivery, title: "gives a tail that read every row and then paused" },
  },
  {
    id: "a tail reads ahead of a paused reader into a buffer",
    file: "packages/core/src/transcript.ts",
    find: `          return [entries, Option.some(entries.at(-1)?.seq ?? last)] as const;
        }),
      );`,
    replace: `          return [entries, Option.some(entries.at(-1)?.seq ?? last)] as const;
        }),
      ).pipe(Stream.buffer({ capacity: "unbounded" }));`,
    catcher: { test: delivery, title: "holds none of them while paused" },
  },
  {
    id: "a tail reads every page from where it started",
    file: "packages/core/src/transcript.ts",
    find: "Option.some(entries.at(-1)?.seq ?? last)",
    replace: "Option.some(last)",
    catcher: {
      test: delivery,
      title: "gives a global and a session tail the rows already in pico.db",
    },
  },
  {
    id: "a tail includes the row at `after`",
    file: "packages/core/src/store.ts",
    find: "WHERE seq > ${after}",
    replace: "WHERE seq >= ${after}",
    catcher: { test: delivery, title: "starts after `after`" },
  },
  {
    id: "a session tail reads every session's rows",
    file: "packages/core/src/store.ts",
    find: '${options.session === undefined ? sql.literal("") : sql`AND session_id = ${options.session}`}',
    replace: "",
    catcher: { test: delivery, title: "of a session gets only that session's rows" },
  },
  {
    id: "a tail skips a corrupt row instead of dying",
    file: "packages/core/src/store.ts",
    find: "Effect.flatMap((rows) => Effect.forEach(rows, (row) => decodeRow(row.session, row))),",
    replace: `Effect.flatMap((rows) =>
            Effect.forEach(rows, (row) => Effect.option(decodeRow(row.session, row))).pipe(
              Effect.map((entries) =>
                entries.flatMap((entry) => (entry._tag === "Some" ? [entry.value] : [])),
              ),
            ),
          ),`,
    catcher: { test: "packages/core/src/pico-db.test.ts", title: "makes a tail die" },
  },
  {
    id: "a tail gives the rows of a page that come before a corrupt row",
    file: "packages/core/src/store.ts",
    find: "Effect.flatMap((rows) => Effect.forEach(rows, (row) => decodeRow(row.session, row))),",
    replace: `Effect.flatMap((rows) =>
            Effect.gen(function* () {
              const entries = [];
              for (const row of rows) {
                const decoded = yield* Effect.exit(decodeRow(row.session, row));
                if (decoded._tag === "Failure")
                  return entries.length > 0 ? entries : yield* Effect.failCause(decoded.cause);
                entries.push(decoded.value);
              }
              return entries;
            }),
          ),`,
    catcher: { test: "packages/core/src/pico-db.test.ts", title: "makes a tail die" },
  },
  {
    id: "a sent input wakes no tail",
    file: "packages/core/src/store.ts",
    find: `            yield* wakeAfterCommit(session);
            return { seq: row.seq, duplicate: false };`,
    replace: "            return { seq: row.seq, duplicate: false };",
    catcher: {
      test: delivery,
      title: "gives a tail that has read every row the one row sent next",
    },
  },
  {
    id: "an appended entry wakes no tail",
    file: "packages/core/src/store.ts",
    find: `            yield* wakeAfterCommit(session);
            return { seq: row.seq, session, at, kind, data };`,
    replace: "            return { seq: row.seq, session, at, kind, data };",
    catcher: { test: commits, title: "gets the reply and the run-end a run appends" },
  },
  {
    id: "a transaction wakes the tails before it begins instead of after it commits",
    file: "packages/core/src/store.ts",
    find: "    transaction: <A, E, R>(effect: Effect.Effect<A, E, R>) => sql.withTransaction(effect),",
    replace: `    transaction: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      wakes.wake("" as SessionId).pipe(
        Effect.andThen(Effect.yieldNow),
        Effect.andThen(sql.withTransaction(effect)),
      ),`,
    also: [
      {
        find: "  const wakeAfterCommit = (session: SessionId) => sql.afterCommit(wakes.wake(session));",
        replace: "  const wakeAfterCommit = (_session: SessionId) => Effect.void;",
      },
    ],
    catcher: {
      test: commits,
      title: "reaches a tail that has read every row only after the commit",
    },
  },
  {
    id: "a session tail is never woken",
    file: "packages/core/src/wake-ups.ts",
    find: "if (only === undefined || only === session)",
    replace: "if (only === undefined)",
    catcher: { test: delivery, title: "of a session gets only that session's rows" },
  },
  {
    id: "shutdown leaves a waiting tail waiting",
    file: "packages/core/src/wake-ups.ts",
    find: "      for (const wakeUp of tails.keys()) Queue.shutdownUnsafe(wakeUp);\n",
    replace: "",
    catcher: { test: commits, title: "a tail that waits for rows when core shuts down" },
  },
  {
    id: "shutdown wakes the tails before it stops their reads",
    file: "packages/core/src/wake-ups.ts",
    find: `  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const wakeUp of tails.keys()) Queue.shutdownUnsafe(wakeUp);
    }),
  );
  const reads = yield* FiberSet.make();
`,
    replace: `  const reads = yield* FiberSet.make();
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const wakeUp of tails.keys()) Queue.shutdownUnsafe(wakeUp);
    }),
  );
`,
    catcher: { test: commits, title: "tails that start while core shuts down" },
  },
  {
    id: "a tail reads pico.db after shutdown",
    file: "packages/core/src/wake-ups.ts",
    find: whileOpen,
    replace: "      effect,",
    catcher: { test: commits, title: "busy when core shuts down" },
  },
  {
    id: "shutdown lets a read that waits for the connection run on the closed pico.db",
    file: "packages/core/src/wake-ups.ts",
    find: whileOpen,
    replace:
      "      Effect.flatMap(FiberSet.run(reads, Effect.void), Fiber.join).pipe(Effect.andThen(effect)),",
    catcher: { test: commits, title: "a tail whose read waits for a pico.db transaction" },
  },
  {
    id: "a stopped tail leaves its read waiting for the connection",
    file: "packages/core/src/wake-ups.ts",
    find: "Effect.onInterrupt(restore(Fiber.join(read)), () => Fiber.interrupt(read))",
    replace: "restore(Fiber.join(read))",
    catcher: { test: commits, title: "tails stopped while their read waits" },
  },
  {
    id: "a tail stopped before it joins its read leaves the read running",
    file: "packages/core/src/wake-ups.ts",
    find: whileOpen,
    replace: unmasked,
    catcher: { test: commits, title: "wherever the scheduler stops them" },
  },
  {
    id: "a tail that ended stays registered",
    file: "packages/core/src/wake-ups.ts",
    find: "(wakeUp) => Effect.sync(() => tails.delete(wakeUp))",
    replace: "() => Effect.void",
    catcher: { test: commits, title: "tails that ended hold no memory" },
  },
];
