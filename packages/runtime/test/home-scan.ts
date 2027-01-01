// @effect-diagnostics nodeBuiltinImport:off
import { Database } from "bun:sqlite";
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { join, relative } from "node:path";

export interface Needle {
  readonly label: string;
  readonly text: string;
}

// `where` is the file or folder, relative to the home. A hit in a database also names its table and
// column; a term in an fts5 index is in the table's `index` column. `value` is the whole row as JSON
// for a database, the file's sha256 for a file content, and `name` or `link to <target>` for a path, so
// that two scans can be compared by value.
export interface Hit {
  readonly needle: string;
  readonly where: string;
  readonly table?: string;
  readonly column?: string;
  readonly value: string;
}

const sqliteMagic = Buffer.from("SQLite format 3\0", "latin1");

const sidecar = /-(?:wal|shm|journal)$/u;

const mentions = (haystack: Buffer | string, needles: ReadonlyArray<Needle>) => {
  const lowered = (
    typeof haystack === "string" ? haystack : haystack.toString("latin1")
  ).toLowerCase();
  return needles.filter(({ text }) => lowered.includes(text.toLowerCase()));
};

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;

const rowText = (row: Record<string, unknown>) =>
  JSON.stringify(row, (_key, value: unknown) =>
    value instanceof Uint8Array ? `blob:${Buffer.from(value).toString("latin1")}` : value,
  );

const scanDatabase = (
  home: string,
  path: string,
  needles: ReadonlyArray<Needle>,
  hit: (found: Hit) => void,
) => {
  const where = relative(home, path);
  const database = new Database(path, { readonly: true });
  try {
    const schema = database
      .query<{ name: string; sql: string | null }, []>("SELECT name, sql FROM sqlite_master")
      .all();
    for (const { name, sql } of schema)
      for (const needle of mentions(`${name}\n${sql ?? ""}`, needles))
        hit({ needle: needle.label, where, table: "sqlite_master", column: "name", value: name });
    const indexes = schema
      .filter(({ sql }) => /^\s*CREATE\s+VIRTUAL\s+TABLE\s.*USING\s+fts5\b/iu.test(sql ?? ""))
      .map(({ name }) => name);
    const shadow = (name: string) =>
      indexes.some((index) =>
        ["data", "idx", "content", "docsize", "config"].some((part) => name === `${index}_${part}`),
      );
    const tables = database
      .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all();
    for (const { name } of tables.filter(({ name }) => !shadow(name))) {
      const columns = database
        .query<{ name: string }, []>(`SELECT name FROM pragma_table_info(${quoted(name)})`)
        .all()
        .map((column) => column.name);
      for (const row of database
        .query<Record<string, unknown>, []>(`SELECT * FROM ${quoted(name)}`)
        .iterate()) {
        const text = rowText(row);
        if (mentions(text, needles).length === 0) continue;
        for (const column of columns) {
          const value = row[column];
          const cell =
            value instanceof Uint8Array
              ? Buffer.from(value)
              : typeof value === "string"
                ? value
                : undefined;
          if (cell !== undefined)
            for (const needle of mentions(cell, needles))
              hit({ needle: needle.label, where, table: name, column, value: text });
        }
      }
    }
    // The shadow tables of an fts5 index hold its terms compressed, and a deleted row's terms stay in
    // them until the index merges, so the index is read through fts5vocab, which lists the terms of the
    // rows that still exist.
    for (const name of indexes) {
      const vocab = `pico_vocab_${name.replaceAll(/\W/gu, "_")}`;
      database.run(
        `CREATE VIRTUAL TABLE temp.${quoted(vocab)} USING fts5vocab('main', '${name.replaceAll("'", "''")}', 'row')`,
      );
      for (const { term } of database
        .query<{ term: string }, []>(`SELECT term FROM temp.${quoted(vocab)}`)
        .iterate())
        for (const needle of mentions(term, needles))
          hit({ needle: needle.label, where, table: name, column: "index", value: term });
    }
  } catch (error) {
    throw new Error(
      `cannot read ${where}: ${error instanceof Error ? error.message : String(error)}`,
    );
  } finally {
    database.close();
  }
};

// Looks in the name of every file, folder and symlink under home, in the content of every file, and
// in every table and column of every SQLite database. A database is found by its header, not its
// name, and is read through SQL, since a deleted row stays in the file's free pages until something
// reuses them. Its -wal, -shm and -journal files are read that way too, not as bytes. What cannot be
// read throws.
export const scanHome = (home: string, needles: ReadonlyArray<Needle>): ReadonlyArray<Hit> => {
  const hits: Hit[] = [];
  const found = new Set<string>();
  const hit = (next: Hit) => {
    const key = JSON.stringify(next);
    if (found.has(key)) return;
    found.add(key);
    hits.push(next);
  };
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      const where = relative(home, path);
      for (const needle of mentions(where, needles))
        hit({ needle: needle.label, where, value: "name" });
      const stat = lstatSync(path);
      if (stat.isDirectory()) walk(path);
      else if (stat.isSymbolicLink()) {
        const target = readlinkSync(path);
        for (const needle of mentions(target, needles))
          hit({ needle: needle.label, where, value: `link to ${target}` });
      } else if (stat.isFile()) {
        const bytes = readFileSync(path);
        if (bytes.subarray(0, sqliteMagic.length).equals(sqliteMagic))
          scanDatabase(home, path, needles, hit);
        else if (!(sidecar.test(path) && existsSync(path.replace(sidecar, ""))))
          for (const needle of mentions(bytes, needles))
            hit({
              needle: needle.label,
              where,
              value: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
            });
      }
    }
  };
  walk(home);
  return hits.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
};

export type Allowed = (
  | { readonly database: RegExp; readonly table: string; readonly column: string }
  | { readonly path: RegExp }
) & { readonly reason: string };

const allows = (entry: Allowed, hit: Hit) =>
  "path" in entry
    ? hit.table === undefined && entry.path.test(hit.where)
    : entry.table === hit.table && entry.column === hit.column && entry.database.test(hit.where);

export const nameOf = (entry: Allowed) =>
  "path" in entry
    ? `the path ${entry.path}`
    : `${entry.database}, table ${entry.table}, column ${entry.column}`;

export const describeHit = (hit: Hit, needles: ReadonlyArray<Needle>) => {
  const text = needles.find(({ label }) => label === hit.needle)?.text;
  const place =
    hit.table === undefined
      ? `${hit.where} (${hit.value === "name" ? "its name" : hit.value.startsWith("link") ? hit.value : "its content"})`
      : `${hit.where}, table ${hit.table}, column ${hit.column}`;
  return `${place} names ${hit.needle}${text === undefined ? "" : ` (${text})`}`;
};

// What a scan found that no entry of allowed explains, and each entry that explains nothing, so that
// fixing a leftover deletes its entry.
export const unexplained = (hits: ReadonlyArray<Hit>, allowed: ReadonlyArray<Allowed>) => ({
  leftovers: hits.filter((hit) => !allowed.some((entry) => allows(entry, hit))),
  unused: allowed.filter((entry) => !hits.some((hit) => allows(entry, hit))),
});

// The plugins in storing that have no hit in their own folder of the home, data/<package>, and
// those of excused that have one. storing maps a plugin's folder name to its package name.
export const unreached = (
  storing: ReadonlyMap<string, string>,
  hits: ReadonlyArray<Hit>,
  excused: Readonly<Record<string, string>>,
) => {
  const reached = (pkg: string) => hits.some(({ where }) => where.startsWith(`data/${pkg}/`));
  return {
    missing: [...storing].filter(([dir, pkg]) => !reached(pkg) && !Object.hasOwn(excused, dir)),
    stale: Object.keys(excused).filter((dir) => {
      const pkg = storing.get(dir);
      return pkg === undefined || reached(pkg);
    }),
  };
};
