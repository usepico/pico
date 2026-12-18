import * as Arr from "effect/Array";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { Call, type Node } from "@usepico/ui-api";
import { chunk, prune, type Refs, shasOf } from "./kept-texts.ts";
import { type ShownRow, shownRow } from "./rows.ts";
import type { AnyTree } from "./tree.ts";

// What this device keeps of what it showed, so it can show it again without the daemon: the roots
// of the last Initialize, the last rows of each view, and the texts Device and Image nodes fetch.

const canonical = (value: unknown): unknown =>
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

type DeviceNode = Extract<Node, { readonly t: "Device" }>;

// A Device's identity across launches: its node's fields, as viewKey writes a call.
export const deviceId = (node: DeviceNode): string => JSON.stringify(canonical(node.p));

export const refsOf = (
  tree: AnyTree,
  into: Refs = { texts: new Set(), devices: new Set() },
): Refs => {
  if (typeof tree === "string" || tree._tag === "Gap") return into;
  const { node } = tree;
  if (node.t === "Device") {
    into.texts.add(node.p.module.sha256);
    into.devices.add(deviceId(node));
  }
  if (node.t === "Image" && "sha256" in node.p.src) into.texts.add(node.p.src.sha256);
  for (const child of tree.children) refsOf(child, into);
  return into;
};

// A row as the database keeps it, with what its nodes need from the kept texts.
export interface RowToKeep {
  readonly key: string;
  readonly order: string;
  readonly node: string;
  readonly texts: ReadonlyArray<string>;
  readonly devices: ReadonlyArray<string>;
}

export const rowToKeep = (row: ShownRow): RowToKeep => {
  const refs = refsOf(row.tree);
  return {
    key: row.key,
    order: row.order,
    node: JSON.stringify(row.node),
    texts: [...refs.texts],
    devices: [...refs.devices],
  };
};

export type Change =
  | { readonly _tag: "All"; readonly rows: ReadonlyArray<RowToKeep> }
  | {
      readonly _tag: "Some";
      readonly put: ReadonlyArray<RowToKeep>;
      readonly dropped: ReadonlyArray<string>;
    };

const Bytes = Schema.Array(Schema.Struct({ bytes: Schema.Int }));
const sumOf = (rows: unknown) =>
  Effect.map(Schema.decodeUnknownEffect(Bytes)(rows), (all) =>
    all.reduce((total, row) => total + row.bytes, 0),
  );
const Devices = Schema.Array(Schema.Struct({ device: Schema.String }));
const devicesOf = (rows: unknown) =>
  Effect.map(Schema.decodeUnknownEffect(Devices)(rows), (all) => all.map((row) => row.device));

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

// Marks the view as shown last of all.
export const markShown = (view: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO views (call, shown, bytes)
      VALUES (${view}, (SELECT COALESCE(MAX(shown), 0) + 1 FROM views), 0)
      ON CONFLICT (call) DO UPDATE SET shown = excluded.shown`;
  });

// Marks the view as shown last of all, and reads the rows kept for it: undefined when none are, as
// for a view that showed no rows, which shows the same.
export const showView = (view: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* markShown(view);
        const rows = yield* Schema.decodeUnknownEffect(StoredRows)(
          yield* sql`SELECT key, ord, node FROM view_rows WHERE call = ${view}`,
        );
        return rows.length === 0
          ? undefined
          : new Map(
              rows.map((row) => [
                row.key,
                shownRow({ key: row.key, order: row.ord, node: row.node }),
              ]),
            );
      }),
    );
  });

// Deletes the view's rows with the keys, or all its rows, and answers their bytes and references.
const dropRows = (view: string, keys?: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    let bytes = 0;
    const removed: Refs = { texts: new Set(), devices: new Set() };
    const drop = (which: Statement.Fragment) =>
      Effect.gen(function* () {
        bytes += yield* sumOf(
          yield* sql`DELETE FROM view_rows WHERE call = ${view} AND ${which} RETURNING bytes`,
        );
        for (const sha256 of yield* shasOf(
          yield* sql`DELETE FROM row_texts WHERE call = ${view} AND ${which} RETURNING sha256`,
        ))
          removed.texts.add(sha256);
        for (const device of yield* devicesOf(
          yield* sql`DELETE FROM row_devices WHERE call = ${view} AND ${which} RETURNING device`,
        ))
          removed.devices.add(device);
      });
    if (keys === undefined) yield* drop(sql.literal("TRUE"));
    else
      for (const keys500 of Arr.chunksOf(keys, chunk)) yield* drop(sql`key IN ${sql.in(keys500)}`);
    return { bytes, removed };
  });

export const writeView = (view: string, change: Change) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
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
          const devices = rows500.flatMap((row) =>
            row.devices.map((device) => ({ call: view, key: row.key, device })),
          );
          if (Arr.isArrayNonEmpty(devices))
            yield* sql`INSERT INTO row_devices ${sql.insert(devices)}`;
        }
        return bytes;
      });
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const gone = yield* dropRows(
          view,
          change._tag === "All"
            ? undefined
            : [...change.dropped, ...change.put.map((row) => row.key)],
        );
        const added = yield* put(change._tag === "All" ? change.rows : change.put);
        yield* sql`INSERT INTO views (call, shown, bytes)
          VALUES (${view}, (SELECT COALESCE(MAX(shown), 0) + 1 FROM views), ${added - gone.bytes})
          ON CONFLICT (call) DO UPDATE SET bytes = bytes + excluded.bytes`;
        yield* prune(gone.removed);
      }),
    );
  });

const Views = Schema.Array(Schema.Struct({ call: Schema.String }));
const Total = Schema.Array(Schema.Struct({ total: Schema.Int }));

// A view can mount after the eviction chose to drop it and before it commits, since the view's read
// of its kept rows waits for the eviction's transaction; the eviction then starts over.
class Remounted extends Data.TaggedError("Remounted") {}

const keptBytes = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [sum] = yield* Schema.decodeUnknownEffect(Total)(
    yield* sql`SELECT COALESCE(SUM(bytes), 0) AS total FROM views`,
  );
  return sum?.total ?? 0;
});

const evictOnce = (cap: number, inUse: (view: string) => boolean) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    if ((yield* keptBytes) <= cap) return;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        let total = yield* keptBytes;
        const views = yield* Schema.decodeUnknownEffect(Views)(
          yield* sql`SELECT call FROM views ORDER BY shown, call`,
        );
        const dropped: Array<string> = [];
        const removed: Refs = { texts: new Set(), devices: new Set() };
        for (const view of views) {
          if (total <= cap) break;
          if (inUse(view.call)) continue;
          const gone = yield* dropRows(view.call);
          yield* sql`DELETE FROM views WHERE call = ${view.call}`;
          for (const sha256 of gone.removed.texts) removed.texts.add(sha256);
          for (const device of gone.removed.devices) removed.devices.add(device);
          dropped.push(view.call);
          total -= gone.bytes;
        }
        yield* prune(removed);
        if (dropped.some(inUse)) return yield* new Remounted();
      }),
    );
  });

// Drops whole views, the least recently shown first, until the rows of all views take at most cap
// bytes. A view in use stays, including one that mounts while the eviction runs.
export const evict = (
  cap: number,
  inUse: (view: string) => boolean,
): Effect.Effect<void, unknown, SqlClient.SqlClient> =>
  evictOnce(cap, inUse).pipe(Effect.catchTag("Remounted", () => evict(cap, inUse)));
