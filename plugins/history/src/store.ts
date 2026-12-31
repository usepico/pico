import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { Sqlite } from "@usepico/sqlite";
import type { Seq, SessionId } from "@usepico/transcript/api";
import { indexedText } from "@usepico/fts/words";
import indexTables from "./migrations/0001-index.ts";

type Role = "user" | "assistant";

export interface Message {
  readonly seq: Seq;
  readonly session: SessionId;
  readonly at: number;
  readonly role: Role;
  readonly from?: string;
  readonly text: string;
}

export interface Filter {
  readonly role?: Role;
  readonly from?: ReadonlyArray<string>;
  readonly since?: number;
  readonly until?: number;
}

interface Scope extends Filter {
  readonly sessions?: ReadonlyArray<string>;
  readonly exceptSessions?: ReadonlyArray<string>;
}

interface Page {
  readonly after?: Seq;
  readonly before?: Seq;
  readonly order: "asc" | "desc";
  readonly limit: number;
}

interface Row {
  readonly seq: Seq;
  readonly session: SessionId;
  readonly at: number;
  readonly role: Role;
  readonly sender: string | null;
  readonly text: string;
}

const names = ["seq", "session", "at", "role", "sender", "text"];
const columns = names.map((name) => `messages.${name}`).join(", ");

const messageOf = ({ sender, ...row }: Row): Message =>
  sender === null ? row : { ...row, from: sender };

const conditions = (sql: SqlClient.SqlClient, scope: Scope) => [
  ...(scope.role === undefined ? [] : [sql`messages.role = ${scope.role}`]),
  ...(scope.from === undefined ? [] : [sql.in("messages.sender", scope.from)]),
  ...(scope.since === undefined ? [] : [sql`messages.at >= ${scope.since}`]),
  ...(scope.until === undefined ? [] : [sql`messages.at < ${scope.until}`]),
  ...(scope.sessions === undefined ? [] : [sql.in("messages.session", scope.sessions)]),
  ...(scope.exceptSessions === undefined || scope.exceptSessions.length === 0
    ? []
    : [sql`messages.session NOT IN ${sql.in(scope.exceptSessions)}`]),
];

const store = (sql: SqlClient.SqlClient) => {
  const insert = (messages: ReadonlyArray<Message>) =>
    Effect.forEach(
      messages,
      (message) =>
        Effect.gen(function* () {
          const added = yield* sql`
            INSERT INTO messages (seq, session, at, role, sender, text)
            VALUES (${message.seq}, ${message.session}, ${message.at}, ${message.role},
                    ${message.from ?? null}, ${message.text})
            ON CONFLICT (seq) DO NOTHING
            RETURNING seq
          `;
          if (added.length > 0)
            yield* sql`INSERT INTO words (rowid, text) VALUES (${message.seq}, ${indexedText(message.text)})`;
        }),
      { discard: true },
    );
  const page = (session: SessionId, filter: Filter, { after, before, order, limit }: Page) =>
    Effect.map(
      sql<Row>`
        SELECT ${sql.literal(columns)} FROM messages
        WHERE messages.session = ${session}
          AND ${sql.and(conditions(sql, filter))}
          ${after === undefined ? sql.literal("") : sql`AND messages.seq > ${after}`}
          ${before === undefined ? sql.literal("") : sql`AND messages.seq < ${before}`}
        ORDER BY messages.seq ${sql.literal(order === "asc" ? "ASC" : "DESC")}
        LIMIT ${limit}
      `,
      (rows) => rows.map(messageOf),
    );
  return {
    insert: (messages: ReadonlyArray<Message>) =>
      Effect.orDie(sql.withTransaction(insert(messages))),
    tailed: (through: Seq, messages: ReadonlyArray<Message>) =>
      Effect.orDie(
        sql.withTransaction(
          Effect.andThen(
            insert(messages),
            sql`
              INSERT INTO tailed (id, through) VALUES (1, ${through})
              ON CONFLICT (id) DO UPDATE SET through = excluded.through
            `,
          ),
        ),
      ),
    through: Effect.orDie(
      Effect.map(
        sql<{ readonly through: Seq }>`SELECT through FROM tailed WHERE id = 1`,
        ([row]) => row?.through,
      ),
    ),
    sessions: Effect.orDie(
      Effect.map(
        sql<{ readonly session: SessionId }>`SELECT DISTINCT session FROM messages`,
        (rows) => rows.map(({ session }) => session),
      ),
    ),
    newest: () =>
      Effect.orDie(
        Effect.map(
          sql<{ readonly seq: Seq | null }>`SELECT max(seq) AS seq FROM messages`,
          ([row]) => row?.seq ?? undefined,
        ),
      ),
    // Drops each session's messages up to a seq. Rewriting the
    // FTS index in the same transaction and truncating the -wal leave no dropped word on disk: a
    // contentless delete only marks the row, and SQLite's own checkpoints keep old -wal frames.
    // openStore truncates the -wal a crash left between the two.
    drop: (sessions: ReadonlyArray<SessionId>, through: Seq) =>
      Effect.orDie(
        Effect.uninterruptible(
          Effect.tap(
            sql.withTransaction(
              Effect.flatMap(
                Effect.forEach(sessions, (session) =>
                  Effect.andThen(
                    sql`DELETE FROM words WHERE rowid IN (SELECT seq FROM messages WHERE session = ${session} AND seq <= ${through})`,
                    sql`DELETE FROM messages WHERE session = ${session} AND seq <= ${through} RETURNING seq`,
                  ),
                ),
                (deleted) => {
                  const dropped = deleted.reduce((count, rows) => count + rows.length, 0);
                  return dropped === 0
                    ? Effect.succeed(dropped)
                    : Effect.as(sql`INSERT INTO words(words) VALUES ('optimize')`, dropped);
                },
              ),
            ),
            (dropped) =>
              dropped === 0 ? Effect.void : Effect.asVoid(sql`PRAGMA wal_checkpoint(TRUNCATE)`),
          ),
        ),
      ),
    // words.rowid is the message's seq, and FTS5 reads matches in rowid order, so newest stops
    // after limit matches; bm25 scores every match. Without a filter, only words is counted.
    // With onePerSession each session answers its first match in the order, and total counts sessions.
    search: (
      match: string,
      scope: Scope,
      {
        order,
        limit,
        offset,
        onePerSession,
      }: {
        order: "relevance" | "newest";
        limit: number;
        offset: number;
        onePerSession: boolean;
      },
    ) => {
      const filters = conditions(sql, scope);
      const slice = sql`LIMIT ${limit} OFFSET ${offset}`;
      const ranking = sql.literal(order === "relevance" ? "rank, " : "");
      const matches = sql.literal(
        order === "relevance" ? `${columns}, bm25(words) AS rank` : columns,
      );
      const rows = onePerSession
        ? sql<Row>`
            WITH matches AS (
              SELECT ${matches} FROM words JOIN messages ON messages.seq = words.rowid
              WHERE words MATCH ${match} AND ${sql.and(filters)}
            ), firsts AS (
              SELECT *, row_number() OVER (PARTITION BY session ORDER BY ${ranking}seq DESC) AS n
              FROM matches
            )
            SELECT ${sql.literal(names.join(", "))} FROM firsts WHERE n = 1
            ORDER BY ${ranking}seq DESC
            ${slice}
          `
        : sql<Row>`
            SELECT ${sql.literal(columns)} FROM words JOIN messages ON messages.seq = words.rowid
            WHERE words MATCH ${match} AND ${sql.and(filters)}
            ORDER BY ${sql.literal(order === "relevance" ? "bm25(words), " : "")}words.rowid DESC
            ${slice}
          `;
      const counted = onePerSession
        ? sql<{ readonly total: number }>`
            SELECT count(DISTINCT messages.session) AS total
            FROM words JOIN messages ON messages.seq = words.rowid
            WHERE words MATCH ${match} AND ${sql.and(filters)}
          `
        : filters.length === 0
          ? sql<{ readonly total: number }>`
              SELECT count(*) AS total FROM words WHERE words MATCH ${match}
            `
          : sql<{ readonly total: number }>`
              SELECT count(*) AS total FROM words JOIN messages ON messages.seq = words.rowid
              WHERE words MATCH ${match} AND ${sql.and(filters)}
            `;
      return Effect.orDie(
        sql.withTransaction(
          Effect.all({
            rows: Effect.map(rows, (found) => found.map(messageOf)),
            total: Effect.map(counted, ([row]) => row?.total ?? 0),
          }),
        ),
      );
    },
    page: (session: SessionId, filter: Filter, range: Page) =>
      Effect.orDie(page(session, filter, range)),
    at: (session: SessionId, seq: Seq) =>
      Effect.orDie(
        Effect.map(
          sql<Row>`SELECT ${sql.literal(columns)} FROM messages WHERE session = ${session} AND seq = ${seq}`,
          (rows) => rows.map(messageOf),
        ),
      ),
  };
};

export type Store = ReturnType<typeof store>;

export const openStore = (dir: string) =>
  Effect.map(
    Effect.tap(Sqlite.open(`${dir}/index-1.db`, { "0001_index": indexTables }), (sql) =>
      Effect.andThen(sql.unsafe("PRAGMA secure_delete = ON"), sql`PRAGMA wal_checkpoint(TRUNCATE)`),
    ),
    store,
  );
