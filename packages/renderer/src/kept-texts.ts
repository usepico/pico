import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

// The texts Device and Image nodes fetch, which this device keeps by their SHA-256 while a kept row
// names them or names a Device whose last render fetched them.

// What a tree needs from the texts this device keeps: the SHA-256 of each text its nodes fetch,
// and the Devices whose renders fetch more.
export interface Refs {
  readonly texts: Set<string>;
  readonly devices: Set<string>;
}

// SQLite binds at most 32766 parameters to a statement.
export const chunk = 500;

const Shas = Schema.Array(Schema.Struct({ sha256: Schema.String }));
export const shasOf = (rows: unknown) =>
  Effect.map(Schema.decodeUnknownEffect(Shas)(rows), (all) => all.map((row) => row.sha256));

// Drops what only the references a write removed kept: the renders of the Devices no kept row names
// any more, and then the texts nothing names. A text nothing named before stays, as one fetched for
// a row this window has yet to write does.
export const prune = (removed: Refs) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const texts = new Set(removed.texts);
    for (const devices of Arr.chunksOf([...removed.devices], chunk))
      for (const sha256 of yield* shasOf(
        yield* sql`DELETE FROM rendered WHERE device IN ${sql.in(devices)}
          AND NOT EXISTS (SELECT 1 FROM row_devices WHERE row_devices.device = rendered.device)
          RETURNING sha256`,
      ))
        texts.add(sha256);
    for (const shas of Arr.chunksOf([...texts], chunk))
      yield* sql`DELETE FROM texts WHERE sha256 IN ${sql.in(shas)}
        AND NOT EXISTS (SELECT 1 FROM row_texts WHERE row_texts.sha256 = texts.sha256)
        AND NOT EXISTS (SELECT 1 FROM rendered WHERE rendered.sha256 = texts.sha256)`;
  });

// Drops what no kept row needs, before the window shows anything.
export const collect = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`DELETE FROM views
        WHERE NOT EXISTS (SELECT 1 FROM view_rows WHERE view_rows.call = views.call)`;
      yield* sql`DELETE FROM rendered
        WHERE NOT EXISTS (SELECT 1 FROM row_devices WHERE row_devices.device = rendered.device)`;
      yield* sql`DELETE FROM texts
        WHERE NOT EXISTS (SELECT 1 FROM row_texts WHERE row_texts.sha256 = texts.sha256)
        AND NOT EXISTS (SELECT 1 FROM rendered WHERE rendered.sha256 = texts.sha256)`;
    }),
  );
});

// What a Device rendered last fetches: the texts it keeps from collection while a kept row names
// the Device.
export const writeRendered = (device: string, texts: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const before = yield* shasOf(
          yield* sql`DELETE FROM rendered WHERE device = ${device} RETURNING sha256`,
        );
        const rows = texts.map((sha256) => ({ device, sha256 }));
        if (Arr.isArrayNonEmpty(rows)) yield* sql`INSERT INTO rendered ${sql.insert(rows)}`;
        yield* prune({ texts: new Set(before), devices: new Set() });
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
