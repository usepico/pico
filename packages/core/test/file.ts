import { Database } from "bun:sqlite";
import * as Schema from "effect/Schema";
import { Entry, type SessionId } from "@pico/plugin-api";

const decodeEntry = Schema.decodeUnknownSync(Entry);
const parseJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

const opened = <A>(database: string, use: (db: Database) => A): A => {
  const db = new Database(database);
  try {
    return use(db);
  } finally {
    db.close();
  }
};

export const transcriptIn = (database: string, session: SessionId): ReadonlyArray<Entry> =>
  opened(database, (db) =>
    db
      .query<{ seq: number; at: number; kind: string; data: string }, [string]>(
        "SELECT seq, created_at AS at, kind, data FROM entries WHERE session_id = ? ORDER BY seq",
      )
      .all(session)
      .map((row) => decodeEntry({ ...row, session, data: parseJson(row.data) })),
  );

export const append = (
  database: string,
  session: SessionId,
  rows: ReadonlyArray<{ readonly kind: Entry["kind"]; readonly data: unknown }>,
): void =>
  opened(database, (db) => {
    const insert = db.query(
      "INSERT INTO entries (session_id, kind, data, created_at) VALUES (?, ?, ?, 0)",
    );
    for (const { kind, data } of rows) insert.run(session, kind, JSON.stringify(data));
  });
