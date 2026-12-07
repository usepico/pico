const test = "packages/sqlite/src/sqlite.test.ts";
const title = "opens <dir>/<name>.db in WAL with foreign keys on, and runs each migration once";

export default [
  {
    id: "sqlite: no incremental auto_vacuum",
    file: "packages/sqlite/src/database.ts",
    find: '  "PRAGMA auto_vacuum = INCREMENTAL",\n',
    replace: "",
    catcher: { test, title },
  },
  {
    id: "sqlite: no WAL",
    file: "packages/sqlite/src/database.ts",
    find: '  "PRAGMA journal_mode = WAL",\n',
    replace: "",
    catcher: { test, title },
  },
  {
    id: "sqlite: foreign keys off",
    file: "packages/sqlite/src/database.ts",
    find: '"PRAGMA foreign_keys = ON",',
    replace: '"PRAGMA foreign_keys = OFF",',
    catcher: { test, title },
  },
  {
    id: "sqlite: synchronous normal",
    file: "packages/sqlite/src/database.ts",
    find: '"PRAGMA synchronous = FULL",',
    replace: '"PRAGMA synchronous = NORMAL",',
    catcher: { test, title },
  },
  {
    id: "sqlite: the file is named after nothing",
    file: "packages/sqlite/src/database.ts",
    find: "filename: `${dir}/${name}.db`,",
    replace: "filename: `${dir}/plugin.db`,",
    catcher: { test, title },
  },
  {
    id: "sqlite: no migrations",
    file: "packages/sqlite/src/database.ts",
    find: "    yield* migrate(migrations).pipe(Effect.provideService(SqlClient.SqlClient, sql));\n",
    replace: "",
    catcher: { test, title },
  },
  {
    id: "sqlite: the migrations given are ignored",
    file: "packages/sqlite/src/migrate.ts",
    find: "Migrator.fromRecord({ ...migrations })",
    replace: "Migrator.fromRecord({})",
    catcher: { test, title },
  },
];
