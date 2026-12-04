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
      test: "packages/core/src/transcript-tail.test.ts",
      title: "gives a tail that has read every row the one row sent next",
    },
  },
];
