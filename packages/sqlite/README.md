# @usepico/sqlite

Opens a plugin's SQLite database with pico's settings and brings its tables up to date.

```ts
const notes = {
  "0001_notes": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE notes (id INTEGER PRIMARY KEY, text TEXT NOT NULL) STRICT`;
    yield* sql`INSERT INTO notes (text) VALUES ('first')`;
  }),
};

// in a plugin's setup, with its data folder in dir
Effect.gen(function* () {
  const sql = yield* Sqlite.open(`${dir}/notes.db`, notes);
  console.log(JSON.stringify(yield* sql`SELECT text FROM notes`));
  console.log(JSON.stringify(yield* sql.unsafe("PRAGMA journal_mode")));
});
```

```
[{"text":"first"}]
[{"journal_mode":"wal"}]
```

## How it behaves

- A migration is a key like `0001_notes` and the work to run. Each runs once, in the order of its number. An open runs the ones not run yet.
- Every database opens with `journal_mode = WAL`, `synchronous = FULL`, `foreign_keys = ON` and `auto_vacuum = INCREMENTAL`. `auto_vacuum` takes effect only on a database that did not exist before.
- The database closes when the plugin stops, which closes the scope of its setup.

## Watch out

- Open each file once per process. A second open while the first is open dies, also through a symlink or a hard link to the file.
- An open runs only migrations numbered above the highest already run. A migration added later with a lower number is skipped without an error.
- A key that is not digits, `_` and a name is skipped without an error, and so is its migration.
- `open` takes a file. It dies on `:memory:`.
