export default [
  {
    id: "send records another sender",
    file: "packages/core/src/sessions.ts",
    find: ".send(session, { ...input, from })",
    replace: '.send(session, { ...input, from: "test/other" as typeof from })',
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "sent inputs read back as input entries",
    },
  },
  {
    id: "Sessions.delete does nothing",
    file: "packages/core/src/sessions.ts",
    find: `      delete: (session) =>
        Effect.orDie(
          Effect.uninterruptible(
            Effect.flatMap(store.deleteSession(session), (deleted) => runs.evict(deleted)),
          ),
        ),`,
    replace: "      delete: () => Effect.void,",
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "a created session exists",
    },
  },
  {
    id: "Sessions.create turns its typed errors into defects",
    file: "packages/core/src/sessions.ts",
    find: 'store.createSession(session).pipe(Effect.catchTag("SqlError", Effect.die))',
    replace: "store.createSession(session).pipe(Effect.orDie)",
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "fails with SessionExists",
    },
  },
  {
    id: "Sessions.send turns SessionNotFound into a defect",
    file: "packages/core/src/sessions.ts",
    find: '.pipe(Effect.catchTag(["SqlError", "SchemaError"], Effect.die))',
    replace: ".pipe(Effect.orDie)",
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "never created fails with SessionNotFound",
    },
  },
  {
    id: "Sessions.create lets SqlError into its error channel",
    file: "packages/core/src/sessions.ts",
    find: 'store.createSession(session).pipe(Effect.catchTag("SqlError", Effect.die))',
    replace: "store.createSession(session)",
    catcher: { typecheck: "packages/core" },
  },
  {
    id: "Sessions.send lets SchemaError into its error channel",
    file: "packages/core/src/sessions.ts",
    find: 'Effect.catchTag(["SqlError", "SchemaError"], Effect.die)',
    replace: 'Effect.catchTag("SqlError", Effect.die)',
    catcher: { typecheck: "packages/core" },
  },
  {
    id: "Transcript.read ignores its options",
    file: "packages/core/src/transcript.ts",
    find: "store.read(session, options)",
    replace: "store.read(session)",
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "read returns the entries after a seq",
    },
  },
  {
    id: "read leaves data as JSON text",
    file: "packages/core/src/rows.ts",
    find: "decodeJson(row.data).pipe(",
    replace: "Effect.succeed(row.data).pipe(",
    catcher: { test: "packages/core/src/pico-db.test.ts", title: "rows of every entry kind" },
  },
  {
    id: "read skips the Entry schema",
    file: "packages/core/src/rows.ts",
    find: "Effect.flatMap((data) => decodeEntry({ ...row, data })),",
    replace: "Effect.map((data) => ({ ...row, data }) as never),",
    catcher: { test: "packages/core/src/pico-db.test.ts", title: "die with a CorruptEntry" },
  },
  {
    id: "Transcript.read turns a corrupt row into no entries",
    file: "packages/core/src/transcript.ts",
    find: "Effect.orDie(store.read(session, options))",
    replace: "Effect.orElseSucceed(store.read(session, options), () => [])",
    catcher: { test: "packages/core/src/pico-db.test.ts", title: "die with a CorruptEntry" },
  },
  {
    id: "CorruptEntry takes only a valid Seq",
    file: "packages/core/src/rows.ts",
    find: "  seq: Schema.Finite,",
    replace: "  seq: Seq,",
    also: [
      {
        find: 'import { Entry, SessionId } from "@pico/plugin-api";',
        replace: 'import { Entry, Seq, SessionId } from "@pico/plugin-api";',
      },
    ],
    catcher: { test: "packages/core/src/pico-db.test.ts", title: "die with a CorruptEntry" },
  },
  {
    id: "CorruptEntry takes only a safe integer",
    file: "packages/core/src/rows.ts",
    find: "  seq: Schema.Finite,",
    replace: "  seq: Schema.Int,",
    catcher: { test: "packages/core/src/pico-db.test.ts", title: "die with a CorruptEntry" },
  },
  {
    id: "Core.layer without Layer.fresh",
    file: "packages/core/src/layer.ts",
    find: `    Layer.fresh,
`,
    replace: "",
    catcher: { test: "packages/core/src/pico-db.test.ts", title: "inside another one's scope" },
  },
];
