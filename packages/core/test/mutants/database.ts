export default [
  {
    id: "drop AUTOINCREMENT",
    file: "packages/core/src/migrations/0001-transcript.ts",
    find: "seq INTEGER PRIMARY KEY AUTOINCREMENT",
    replace: "seq INTEGER PRIMARY KEY",
    catcher: { test: "packages/core/src/storage-contract.test.ts", title: "seq is not reused" },
  },
  {
    id: "drop ON DELETE CASCADE on parent_id",
    file: "packages/core/src/migrations/0001-transcript.ts",
    find: "parent_id TEXT REFERENCES sessions(id) ON DELETE CASCADE",
    replace: "parent_id TEXT REFERENCES sessions(id)",
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "deleting a session removes it, its descendants",
    },
  },
  {
    id: "drop ON DELETE CASCADE on entries.session_id",
    file: "packages/core/src/migrations/0001-transcript.ts",
    find: "session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE",
    replace: "session_id TEXT NOT NULL REFERENCES sessions(id)",
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "deleting a session removes it, its descendants",
    },
  },
  {
    id: "foreign keys off",
    file: "packages/core/src/database.ts",
    find: '"PRAGMA foreign_keys = ON",',
    replace: '"PRAGMA foreign_keys = OFF",',
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "deleting a session removes it, its descendants",
    },
  },
  {
    id: "rerun 0001 on every open",
    file: "packages/core/src/database.ts",
    find: `  yield* migrate;
`,
    replace: `  yield* sql.unsafe("DROP TABLE IF EXISTS effect_sql_migrations");
  yield* migrate;
`,
    catcher: {
      test: "packages/core/src/pico-db.test.ts",
      title: "opening it again changes nothing",
    },
  },
  {
    id: "Migrator keeps its bookkeeping in another table",
    file: "packages/core/src/migrate.ts",
    find: "Migrator.make({})({ loader })",
    replace: 'Migrator.make({})({ loader, table: "pico_migrations" })',
    catcher: {
      test: "packages/core/src/pico-db.test.ts",
      title: "opening it again changes nothing",
    },
  },
  {
    id: "auto_vacuum after WAL",
    file: "packages/core/src/database.ts",
    find: `  "PRAGMA auto_vacuum = INCREMENTAL",
  "PRAGMA journal_mode = WAL",`,
    replace: `  "PRAGMA journal_mode = WAL",
  "PRAGMA auto_vacuum = INCREMENTAL",`,
    catcher: {
      test: "packages/core/src/pico-db.test.ts",
      title: "opening it again changes nothing",
    },
  },
  {
    id: "auto_vacuum after the Migrator",
    file: "packages/core/src/database.ts",
    find: `  "PRAGMA auto_vacuum = INCREMENTAL",
`,
    replace: "",
    also: [
      {
        find: `  yield* migrate;
`,
        replace: `  yield* migrate;
  yield* sql.unsafe("PRAGMA auto_vacuum = INCREMENTAL");
`,
      },
    ],
    catcher: {
      test: "packages/core/src/pico-db.test.ts",
      title: "opening it again changes nothing",
    },
  },
  {
    id: "no WAL",
    file: "packages/core/src/database.ts",
    find: '  "PRAGMA journal_mode = WAL",',
    replace: "",
    catcher: {
      test: "packages/core/src/pico-db.test.ts",
      title: "opening it again changes nothing",
    },
  },
  {
    id: "open a newer database anyway",
    file: "packages/core/src/migrate.ts",
    find: "if (migration > newest) return",
    replace: "if (false) return",
    catcher: { test: "packages/core/src/pico-db.test.ts", title: "and stays as it was" },
  },
  {
    id: "too-new check removed before the pragmas",
    file: "packages/core/src/database.ts",
    find: `  yield* rejectNewer;
  for (const pragma`,
    replace: "  for (const pragma",
    catcher: { test: "packages/core/src/pico-db.test.ts", title: "and stays as it was" },
  },
  {
    id: "too-new check after the pragmas",
    file: "packages/core/src/database.ts",
    find: `  yield* rejectNewer;
  for (const pragma of pragmas) yield* sql.unsafe(pragma);
`,
    replace: `  for (const pragma of pragmas) yield* sql.unsafe(pragma);
  yield* rejectNewer;
`,
    catcher: { test: "packages/core/src/pico-db.test.ts", title: "and stays as it was" },
  },
  {
    id: "post-Migrator too-new check removed",
    file: "packages/core/src/database.ts",
    find: `  yield* migrate;
  yield* rejectNewer;
`,
    replace: `  yield* migrate;
`,
    catcher: {
      test: "packages/core/src/pico-db.test.ts",
      title: "migrates while this one opens it",
    },
  },
  {
    id: "secure_delete OFF",
    file: "packages/core/src/database.ts",
    find: '"PRAGMA secure_delete = ON",',
    replace: '"PRAGMA secure_delete = OFF",',
    catcher: {
      test: "packages/core/src/pico-db.test.ts",
      title: "the file holds no copy of its entries' text",
    },
  },
  {
    id: "remove the PRAGMA secure_delete = ON line (SQLite's default, FAST)",
    file: "packages/core/src/database.ts",
    find: `  "PRAGMA secure_delete = ON",
`,
    replace: "",
    catcher: {
      test: "packages/core/src/pico-db.test.ts",
      title: "the file holds no copy of its entries' text",
    },
  },
  {
    id: "the store locks other connections out",
    file: "packages/core/src/database.ts",
    find: '  "PRAGMA secure_delete = ON",',
    replace: `  "PRAGMA secure_delete = ON",
  "PRAGMA locking_mode = EXCLUSIVE",`,
    catcher: {
      test: "packages/core/src/pico-db.test.ts",
      title: "another connection reads committed sessions",
    },
  },
];
