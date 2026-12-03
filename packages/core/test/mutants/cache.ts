const cache = "packages/core/src/session-cache.test.ts";
const catchUp = "packages/core/src/catch-up.test.ts";

export default [
  {
    id: "a cached session expires after 6 idle minutes",
    file: "packages/core/src/session-cache.ts",
    find: "const idleTimeToLive = Duration.minutes(5);",
    replace: "const idleTimeToLive = Duration.minutes(6);",
    catcher: { test: cache, title: "loads a session once while its model calls come within" },
  },
  {
    id: "a cached session expires after 4 idle minutes",
    file: "packages/core/src/session-cache.ts",
    find: "const idleTimeToLive = Duration.minutes(5);",
    replace: "const idleTimeToLive = Duration.minutes(4);",
    catcher: { test: cache, title: "loads a session once while its model calls come within" },
  },
  {
    id: "a failed load stays cached",
    file: "packages/core/src/session-cache.ts",
    find: `          const { built, lastUsed } = yield* RcMap.get(cache, session).pipe(
            // RcMap keeps a failed lookup for its idle time and returns that failure to later gets.
            Effect.onError(() => RcMap.invalidate(cache, session)),
          );`,
    replace: "          const { built, lastUsed } = yield* RcMap.get(cache, session);",
    catcher: { test: cache, title: "keeps no failed load" },
  },
  {
    id: "lastUsed stays the load time",
    file: "packages/core/src/session-cache.ts",
    find: `          yield* Effect.addFinalizer(() =>
            Effect.flatMap(Clock.currentTimeMillis, (now) => Ref.set(lastUsed, now)),
          );
`,
    replace: "",
    catcher: {
      test: cache,
      title: "lists the cached sessions with the time of their last release",
    },
  },
  {
    id: "lastUsed is the time the model call began",
    file: "packages/core/src/session-cache.ts",
    find: `          yield* Effect.addFinalizer(() =>
            Effect.flatMap(Clock.currentTimeMillis, (now) => Ref.set(lastUsed, now)),
          );`,
    replace: `          const acquired = yield* Clock.currentTimeMillis;
          yield* Effect.addFinalizer(() => Ref.set(lastUsed, acquired));`,
    catcher: { test: cache, title: "dates lastUsed to the end of a long model call" },
  },
  {
    id: "a session is listed only once its load ends",
    file: "packages/core/src/session-cache.ts",
    find: `          const lastUsed = yield* Ref.make(yield* Clock.currentTimeMillis);
          dated.set(session, lastUsed);
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => dated.get(session) === lastUsed && dated.delete(session)),
          );
          const built = yield* Effect.flatMap(builder, ({ load }) => load(session));`,
    replace: `          const built = yield* Effect.flatMap(builder, ({ load }) => load(session));
          const lastUsed = yield* Ref.make(yield* Clock.currentTimeMillis);
          dated.set(session, lastUsed);
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => dated.get(session) === lastUsed && dated.delete(session)),
          );`,
    catcher: { test: cache, title: "lists a session while its load runs" },
  },
  {
    id: "listing a session restarts its idle time",
    file: "packages/core/src/session-cache.ts",
    find: "({ id, lastUsed }) => Effect.map(Ref.get(lastUsed), (time) => ({ id, lastUsed: time })),",
    replace:
      "({ id, lastUsed }) => Effect.andThen(RcMap.touch(cache, id), Effect.map(Ref.get(lastUsed), (time) => ({ id, lastUsed: time }))),",
    catcher: {
      test: cache,
      title: "lists the cached sessions with the time of their last release",
    },
  },
  {
    id: "cached lists a session evicted while its model call runs",
    file: "packages/core/src/session-cache.ts",
    find: "const cached = Effect.flatMap(RcMap.keys(cache), (ids) =>",
    replace: "const cached = Effect.flatMap(Effect.sync(() => dated.keys()), (ids) =>",
    catcher: { test: catchUp, title: "while its model call runs lets the call finish" },
  },
  {
    id: "evict does nothing",
    file: "packages/core/src/session-cache.ts",
    find: "Effect.forEach(ids, (id) => RcMap.invalidate(cache, id), { discard: true });",
    replace: "Effect.void;",
    catcher: {
      test: cache,
      title: "lists the cached sessions with the time of their last release",
    },
  },
  {
    id: "a catch-up keeps nothing it applied",
    file: "packages/core/src/session-cache.ts",
    find: "        yield* Ref.update(cell, (cached) => (applied.lastSeq > cached.lastSeq ? applied : cached));\n",
    replace: "",
    catcher: { test: catchUp, title: "applies each entry to each context.entry hook once" },
  },
  {
    id: "a late catch-up replaces a newer cached Context",
    file: "packages/core/src/session-cache.ts",
    find: "        yield* Ref.update(cell, (cached) => (applied.lastSeq > cached.lastSeq ? applied : cached));\n",
    replace: "        yield* Ref.set(cell, applied);\n",
    catcher: { test: catchUp, title: "never moves the cached Context back" },
  },
  {
    id: "an acquire sends the Context of the last model call without the entries since",
    file: "packages/core/src/session-cache.ts",
    find: "          const { applied } = yield* advance(session, built);",
    replace: "          const applied = yield* Ref.get(built);",
    catcher: {
      test: catchUp,
      title: "gives the provider on each call the Context a fresh load gives",
    },
  },
  {
    id: "the run holds its session through its action calls",
    file: "packages/core/src/runs.ts",
    find: "        const runEnd = yield* body(run).pipe(",
    replace: "        const runEnd = yield* cache.use(run.session, () => body(run)).pipe(",
    catcher: { test: cache, title: "loads a session once while its model calls come within" },
  },
  {
    id: "a model-result applies to a fresh load instead of the copy the call holds",
    file: "packages/core/src/runs.ts",
    find: "              const { before, applied } = yield* through(entry.seq);",
    replace:
      "              const applied = yield* (yield* prepared).builder.load(session);\n              const before = applied;",
    catcher: { test: catchUp, title: "while its model call runs lets the call finish" },
  },
  {
    id: "delete evicts only the session it names",
    file: "packages/core/src/runs.ts",
    find: "          yield* cache.evict([...deleted]);",
    replace: "          yield* cache.evict([session]);",
    catcher: { test: cache, title: "drops a deleted session and every child it deleted" },
  },
  {
    id: "an interrupt between the delete's commit and its eviction leaves the sessions cached",
    file: "packages/core/src/runs.ts",
    find: "    const remove = (session: SessionId) =>\n      Effect.uninterruptible(",
    replace: "    const remove = (session: SessionId) =>\n      Effect.interruptible(",
    also: [
      {
        find: "              yield* cache.evict([...deleted]);\n              return yield* fibers.of((run) => deleted.has(run.session));\n            }),\n          );\n",
        replace:
          "              return { deleted, fibers: yield* fibers.of((run) => deleted.has(run.session)) };\n            }),\n          );\n          yield* cache.evict([...targets.deleted]);\n",
      },
      {
        find: "          yield* fibers.stop(targets);\n",
        replace: "          yield* fibers.stop(targets.fibers);\n",
      },
    ],
    catcher: { test: cache, title: "though the delete is interrupted right after it commits" },
  },
  {
    id: "evict dies inside a context hook",
    file: "packages/core/src/sessions.ts",
    find: "      evict: runs.evict,",
    replace: `      evict: (ids) =>
        Effect.gen(function* () {
          if ((yield* InContextHook).running) return yield* Effect.die("evict in a context hook");
          return yield* runs.evict(ids);
        }),`,
    catcher: { test: catchUp, title: "by a context hook of its own" },
  },
  {
    id: "deleteSession reports only the session it names",
    file: "packages/core/src/store.ts",
    find: `              UNION ALL
              SELECT sessions.id FROM sessions JOIN tree ON sessions.parent_id = tree.id
`,
    replace: "",
    catcher: { test: cache, title: "drops a deleted session and every child it deleted" },
  },
  {
    id: "reading a transcript evicts its session",
    file: "packages/core/src/transcript.ts",
    find: 'export const transcriptOf = (store: Store["Service"]): Context.Context<Transcript> =>',
    replace:
      'export const transcriptOf = (store: Store["Service"], runs: { readonly evict: (ids: ReadonlyArray<string>) => Effect.Effect<void> }): Context.Context<Transcript> =>',
    also: [
      {
        find: "read: (session, options) => Effect.orDie(store.read(session, options)),",
        replace:
          "read: (session, options) => Effect.andThen(runs.evict([session]), Effect.orDie(store.read(session, options))),",
      },
      {
        file: "packages/core/src/load.ts",
        find: "    const transcript = transcriptOf(store);\n",
        replace: "",
      },
      {
        file: "packages/core/src/load.ts",
        find: "    const runs = yield* makeRuns(store, state);\n",
        replace:
          "    const runs = yield* makeRuns(store, state);\n    const transcript = transcriptOf(store, runs);\n",
      },
    ],
    catcher: { test: cache, title: "is neither filled nor touched by reading a transcript" },
  },
  {
    id: "a catch-up records its batch as applied before its hooks run",
    file: "packages/core/src/session-cache.ts",
    find: "        const before = yield* Effect.reduce(due.slice(0, -1), () => built, apply);",
    replace:
      "        const ahead = due.at(-1);\n        if (ahead !== undefined) yield* Ref.set(cell, { ...built, lastSeq: ahead.seq });\n        const before = yield* Effect.reduce(due.slice(0, -1), () => built, apply);",
    catcher: { test: catchUp, title: "a catch-up interrupted while its hooks run" },
  },
];
