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
    find: "const file = `${dir}/${name}.db`;",
    replace: "const file = `${dir}/plugin.db`;",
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
  {
    id: "sqlite: a second open of the same file is allowed",
    file: "packages/sqlite/src/database.ts",
    find: "        return first === undefined\n",
    replace: "        return first === undefined || Math.random() < 2\n",
    catcher: {
      test,
      title:
        "refuses a second open of the same file while the first is open, also through a symlink or a hard link",
    },
  },
  {
    id: "sqlite: another name of the file, a symlink or a hard link, opens it twice",
    file: "packages/sqlite/src/database.ts",
    find: "    return { id: `${dev}:${Option.getOrElse(ino, () => file)}`, path: yield* fs.realPath(file) };",
    replace: "    return { id: file, path: yield* fs.realPath(file) };",
    catcher: {
      test,
      title:
        "refuses a second open of the same file while the first is open, also through a symlink or a hard link",
    },
  },
  {
    id: "sqlite: the dir given is ignored",
    file: "packages/sqlite/src/database.ts",
    find: "const open = (dir: string, migrations: Migrations) =>",
    replace: 'const open = (_dir: string, migrations: Migrations, dir = "/nonexistent/notes") =>',
    catcher: { test, title },
  },
];
