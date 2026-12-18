import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Call } from "@usepico/ui-api";
import { type ShownRow, shownRow } from "./rows.ts";
import type { DaemonTree } from "./tree.ts";

// What this device keeps of what it showed, so it can show it again without the daemon: the roots
// of the last Initialize, the last rows of each view, and the texts Device and Image nodes fetch.

const canonical = (value: Schema.Json): Schema.Json =>
  Array.isArray(value)
    ? value.map(canonical)
    : typeof value === "object" && value !== null
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([key, item]) => [key, canonical(item)]),
        )
      : value;

// A view's identity: the JSON of its call with every object's keys sorted, as pico/layout tells
// its tabs apart.
export const viewKey = (call: Call): string => JSON.stringify(canonical(call));

const textsOf = (tree: DaemonTree, into: Set<string>): Set<string> => {
  if (typeof tree === "string" || tree._tag === "Gap") return into;
  const { node } = tree;
  if (node.t === "Device") into.add(node.p.module.sha256);
  if (node.t === "Image" && "sha256" in node.p.src) into.add(node.p.src.sha256);
  for (const child of tree.children) textsOf(child, into);
  return into;
};

// A row as the database keeps it, with the SHA-256 of each text its nodes fetch.
export interface RowToKeep {
  readonly key: string;
  readonly order: string;
  readonly node: string;
  readonly texts: ReadonlyArray<string>;
}

export const rowToKeep = (row: ShownRow): RowToKeep => ({
  key: row.key,
  order: row.order,
  node: JSON.stringify(row.node),
  texts: [...textsOf(row.tree, new Set())],
});

// Rows to write for a view: every row in place of all it had, or the rows that changed and the
// keys of the rows that went.
export type Change =
  | { readonly _tag: "All"; readonly rows: ReadonlyArray<RowToKeep> }
  | {
      readonly _tag: "Some";
      readonly put: ReadonlyArray<RowToKeep>;
      readonly dropped: ReadonlyArray<string>;
    };

// SQLite binds at most 32766 parameters to a statement.
const chunk = 500;

const Bytes = Schema.Array(Schema.Struct({ bytes: Schema.Int }));
const sumOf = (rows: unknown) =>
  Effect.map(Schema.decodeUnknownEffect(Bytes)(rows), (all) =>
    all.reduce((total, row) => total + row.bytes, 0),
  );

const StoredRoots = Schema.Array(
  Schema.Struct({ calls: Schema.fromJsonString(Schema.Array(Call)) }),
);

export const readRoots = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* Schema.decodeUnknownEffect(StoredRoots)(
    yield* sql`SELECT calls FROM roots WHERE id = 0`,
  );
  return row?.calls;
});

export const writeRoots = (calls: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO roots (id, calls) VALUES (0, ${calls})
      ON CONFLICT (id) DO UPDATE SET calls = excluded.calls`;
  });

const StoredRows = Schema.Array(
  Schema.Struct({
    key: Schema.String,
    ord: Schema.String,
    node: Schema.fromJsonString(Schema.Unknown),
  }),
);

// Marks the view as shown last of all, and answers whether any rows are kept for it.
export const markShown = (view: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const marked = yield* sql`UPDATE views SET shown = (SELECT MAX(shown) + 1 FROM views)
      WHERE call = ${view} RETURNING call`;
    return marked.length > 0;
  });

// Marks the view as shown last of all, and reads the rows kept for it: undefined when none are.
export const showView = (view: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        if (!(yield* markShown(view))) return undefined;
        const rows = yield* Schema.decodeUnknownEffect(StoredRows)(
          yield* sql`SELECT key, ord, node FROM view_rows WHERE call = ${view}`,
        );
        return new Map(
          rows.map((row) => [row.key, shownRow({ key: row.key, order: row.ord, node: row.node })]),
        );
      }),
    );
  });

export const writeView = (view: string, change: Change) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const drop = (keys: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        let bytes = 0;
        for (const keys500 of Arr.chunksOf(keys, chunk)) {
          bytes += yield* sumOf(
            yield* sql`DELETE FROM view_rows WHERE call = ${view} AND key IN ${sql.in(keys500)}
              RETURNING bytes`,
          );
          yield* sql`DELETE FROM row_texts WHERE call = ${view} AND key IN ${sql.in(keys500)}`;
        }
        return bytes;
      });
    const put = (rows: ReadonlyArray<RowToKeep>) =>
      Effect.gen(function* () {
        let bytes = 0;
        for (const rows500 of Arr.chunksOf(rows, chunk)) {
          if (!Arr.isArrayNonEmpty(rows500)) continue;
          bytes += yield* sumOf(
            yield* sql`INSERT INTO view_rows ${sql.insert(
              Arr.map(rows500, (row) => ({
                call: view,
                key: row.key,
                ord: row.order,
                node: row.node,
              })),
            )} RETURNING bytes`,
          );
          const texts = rows500.flatMap((row) =>
            row.texts.map((sha256) => ({ call: view, key: row.key, sha256 })),
          );
          if (Arr.isArrayNonEmpty(texts)) yield* sql`INSERT INTO row_texts ${sql.insert(texts)}`;
        }
        return bytes;
      });
    yield* sql.withTransaction(
      Effect.gen(function* () {
        let gone: number;
        if (change._tag === "All") {
          gone = yield* sumOf(
            yield* sql`DELETE FROM view_rows WHERE call = ${view} RETURNING bytes`,
          );
          yield* sql`DELETE FROM row_texts WHERE call = ${view}`;
        } else gone = yield* drop([...change.dropped, ...change.put.map((row) => row.key)]);
        const added = yield* put(change._tag === "All" ? change.rows : change.put);
        yield* sql`INSERT INTO views (call, shown, bytes)
          VALUES (${view}, COALESCE((SELECT MAX(shown) FROM views), 0) + 1, ${added - gone})
          ON CONFLICT (call) DO UPDATE SET bytes = bytes + excluded.bytes`;
      }),
    );
  });

const Views = Schema.Array(Schema.Struct({ call: Schema.String, bytes: Schema.Int }));
const Total = Schema.Array(Schema.Struct({ total: Schema.Int }));

const dropView = (view: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DELETE FROM view_rows WHERE call = ${view}`;
    yield* sql`DELETE FROM row_texts WHERE call = ${view}`;
    yield* sql`DELETE FROM views WHERE call = ${view}`;
  });

// Deletes each text no kept row names.
export const collectTexts = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DELETE FROM texts WHERE sha256 NOT IN (SELECT sha256 FROM row_texts)`;
});

// Drops whole views, the least recently shown first, until the rows of all views take at most cap
// bytes, and then the texts no row names any more. A view in use stays.
export const evict = (cap: number, inUse: (view: string) => boolean) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const [sum] = yield* Schema.decodeUnknownEffect(Total)(
          yield* sql`SELECT COALESCE(SUM(bytes), 0) AS total FROM views`,
        );
        let total = sum?.total ?? 0;
        if (total <= cap) return;
        const views = yield* Schema.decodeUnknownEffect(Views)(
          yield* sql`SELECT call, bytes FROM views ORDER BY shown, call`,
        );
        for (const view of views) {
          if (total <= cap) break;
          if (inUse(view.call)) continue;
          yield* dropView(view.call);
          total -= view.bytes;
        }
        yield* collectTexts;
      }),
    );
  });

const Texts = Schema.Array(Schema.Struct({ text: Schema.String }));

export const readText = (sha256: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* Schema.decodeUnknownEffect(Texts)(
      yield* sql`SELECT text FROM texts WHERE sha256 = ${sha256}`,
    );
    return row?.text;
  });

export const writeText = (sha256: string, text: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO texts (sha256, text) VALUES (${sha256}, ${text})
      ON CONFLICT (sha256) DO UPDATE SET text = excluded.text`;
  });

export const dropText = (sha256: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DELETE FROM texts WHERE sha256 = ${sha256}`;
  });
