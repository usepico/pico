// @effect-diagnostics nodeBuiltinImport:off
import { Database } from "bun:sqlite";
import { lstatSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { join, relative } from "node:path";

export interface Needle {
  readonly label: string;
  readonly text: string;
}

export interface Hit {
  readonly needle: string;
  readonly kind: "name" | "content" | "link" | "cell";
  readonly where: string;
  readonly table?: string;
  readonly column?: string;
  readonly value: string;
}

const sqliteMagic = Buffer.from("SQLite format 3\0", "latin1");

const sidecar = /-(?:wal|shm|journal)$/u;

const isDatabase = (bytes: Buffer) => bytes.subarray(0, sqliteMagic.length).equals(sqliteMagic);

const isDatabaseFile = (path: string) => {
  try {
    return isDatabase(readFileSync(path));
  } catch {
    return false;
  }
};

const sha256 = (bytes: Buffer) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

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
        hit({
          needle: needle.label,
          kind: "cell",
          where,
          table: "sqlite_master",
          column: "name",
          value: name,
        });
    const indexes = schema
      .filter(({ sql }) => /^\s*CREATE\s+VIRTUAL\s+TABLE\s.*USING\s+fts5\b/iu.test(sql ?? ""))
      .map(({ name }) => name);
    for (const name of indexes)
      if (
        /tokenize\s*=\s*['"]?\s*trigram/iu.test(
          schema.find((table) => table.name === name)?.sql ?? "",
        )
      )
        throw new Error(
          `${name} has a trigram tokenizer, whose terms cut words, so a word is not found in it`,
        );
    const shadow = (name: string) =>
      indexes.some((index) =>
        ["data", "idx", "content", "docsize", "config"].some((part) => name === `${index}_${part}`),
      );
    const tables = database
      .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all();
    for (const { name } of tables.filter(({ name }) => !shadow(name))) {
      for (const row of database
        .query<Record<string, unknown>, []>(`SELECT * FROM ${quoted(name)}`)
        .iterate()) {
        const text = rowText(row);
        if (mentions(text, needles).length === 0) continue;
        for (const [column, value] of Object.entries(row)) {
          const cell =
            value instanceof Uint8Array
              ? Buffer.from(value)
              : typeof value === "string"
                ? value
                : undefined;
          if (cell !== undefined)
            for (const needle of mentions(cell, needles))
              hit({
                needle: needle.label,
                kind: "cell",
                where,
                table: name,
                column,
                value: text,
              });
        }
      }
    }
    // Terms of deleted rows stay in the fts5 shadow tables until a merge, so read them through fts5vocab.
    for (const name of indexes) {
      const vocab = `pico_vocab_${name.replaceAll(/\W/gu, "_")}`;
      database.run(
        `CREATE VIRTUAL TABLE temp.${quoted(
          vocab,
        )} USING fts5vocab('main', '${name.replaceAll("'", "''")}', 'row')`,
      );
      for (const { term } of database
        .query<{ term: string }, []>(`SELECT term FROM temp.${quoted(vocab)}`)
        .iterate())
        for (const needle of mentions(term, needles))
          hit({
            needle: needle.label,
            kind: "cell",
            where,
            table: name,
            column: "index",
            value: term,
          });
    }
  } catch (error) {
    throw new Error(
      `cannot read ${where}: ${error instanceof Error ? error.message : String(error)}`,
    );
  } finally {
    database.close();
  }
};

// Deleted rows stay in free pages and the -wal file, so a database is read through SQL.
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
      const stat = lstatSync(path);
      const bytes = stat.isFile() ? readFileSync(path) : undefined;
      const value = stat.isDirectory()
        ? "directory"
        : stat.isSymbolicLink()
          ? `link to ${readlinkSync(path)}`
          : bytes === undefined
            ? "special file"
            : sha256(bytes);
      for (const needle of mentions(where, needles))
        hit({ needle: needle.label, kind: "name", where, value });
      if (stat.isDirectory()) walk(path);
      else if (stat.isSymbolicLink()) {
        for (const needle of mentions(value, needles))
          hit({ needle: needle.label, kind: "link", where, value });
      } else if (bytes !== undefined) {
        if (isDatabase(bytes)) scanDatabase(home, path, needles, hit);
        else if (!(sidecar.test(path) && isDatabaseFile(path.replace(sidecar, ""))))
          for (const needle of mentions(bytes, needles))
            hit({ needle: needle.label, kind: "content", where, value });
      }
    }
  };
  walk(home);
  return hits.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
};

export type Allowed = (
  | {
      readonly database: RegExp;
      readonly table: string;
      readonly column: string;
    }
  | { readonly path: RegExp }
) & { readonly reason: string };

const allows = (entry: Allowed, hit: Hit) =>
  "path" in entry
    ? hit.kind !== "cell" && entry.path.test(hit.where)
    : entry.table === hit.table && entry.column === hit.column && entry.database.test(hit.where);

export const nameOf = (entry: Allowed) =>
  "path" in entry
    ? `the path ${entry.path}`
    : `${entry.database}, table ${entry.table}, column ${entry.column}`;

export const describeHit = (hit: Hit, needles: ReadonlyArray<Needle>) => {
  const text = needles.find(({ label }) => label === hit.needle)?.text;
  const place =
    hit.kind === "cell"
      ? `${hit.where}, table ${hit.table}, column ${hit.column}`
      : `${hit.where} (${
          hit.kind === "name" ? "its name" : hit.kind === "link" ? hit.value : "its content"
        })`;
  return `${place} names ${hit.needle}${text === undefined ? "" : ` (${text})`}`;
};

export const unexplained = (hits: ReadonlyArray<Hit>, allowed: ReadonlyArray<Allowed>) => ({
  leftovers: hits.filter((hit) => !allowed.some((entry) => allows(entry, hit))),
  unused: allowed.filter((entry) => !hits.some((hit) => allows(entry, hit))),
});

export const unreached = (storing: ReadonlyMap<string, string>, hits: ReadonlyArray<Hit>) =>
  [...storing].filter(([, pkg]) => !hits.some(({ where }) => where.startsWith(`data/${pkg}/`)));

export const unseen = (needles: ReadonlyArray<Needle>, hits: ReadonlyArray<Hit>) =>
  needles.filter(({ label }) => !hits.some(({ needle }) => needle === label));
