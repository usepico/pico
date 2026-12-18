import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

export interface Refs {
  readonly texts: Set<string>;
  readonly devices: Set<string>;
}

// SQLite binds at most 32766 parameters to a statement.
export const chunk = 500;

const Shas = Schema.Array(Schema.Struct({ sha256: Schema.String }));
export const shasOf = (rows: unknown) =>
  Effect.map(Schema.decodeUnknownEffect(Shas)(rows), (all) => all.map((row) => row.sha256));

// Only texts the write removed a reference to go, so a text fetched for a row this window has yet
// to write stays.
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
    const [kept] = yield* sql`SELECT 1 FROM texts WHERE sha256 = ${sha256}`;
    // A window keeps a text again each time a node names it, so only a missing one is written.
    if (kept === undefined)
      yield* sql`INSERT INTO texts (sha256, text) VALUES (${sha256}, ${text})`;
  });

export const dropText = (sha256: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DELETE FROM texts WHERE sha256 = ${sha256}`;
  });
