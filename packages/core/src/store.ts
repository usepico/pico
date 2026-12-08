import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import {
  type Context as SessionContext,
  InputConflict,
  ParentNotFound,
  Seq,
  SessionExists,
  type SessionId,
  SessionNotFound,
} from "@pico/plugin-api";
import { appended, decodeRow, encodeInput, type Input, type Row } from "./rows.ts";
import type { RunRef, RunState } from "./open-run.ts";
import { RunMark } from "./run-entries.ts";
import { wakeUps } from "./wake-ups.ts";

type Appended = typeof appended;

const decodeMarks = Schema.decodeUnknownEffect(Schema.Array(RunMark));
const decodeSeen = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Struct({ seen: Seq })));

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const wakes = yield* wakeUps;
  const wakeAfterCommit = (session: SessionId) => sql.afterCommit(wakes.wake(session));
  const selectEntries = sql.literal(
    "SELECT seq, session_id AS session, created_at AS at, kind, data FROM entries",
  );
  const sessionExists = (session: SessionId) =>
    Effect.map(sql`SELECT 1 FROM sessions WHERE id = ${session}`, (rows) => rows.length > 0);
  const read = (
    session: SessionId,
    options?: {
      readonly order?: "asc" | "desc";
      readonly after?: Seq;
      readonly from?: Seq;
      readonly before?: Seq;
      readonly limit?: number;
    },
  ) =>
    sql<Row>`
      ${selectEntries}
      WHERE session_id = ${session}
      ${options?.after === undefined ? sql.literal("") : sql`AND seq > ${options.after}`}
      ${options?.from === undefined ? sql.literal("") : sql`AND seq >= ${options.from}`}
      ${options?.before === undefined ? sql.literal("") : sql`AND seq < ${options.before}`}
      ORDER BY seq ${sql.literal(options?.order === "desc" ? "DESC" : "ASC")}
      ${options?.limit === undefined ? sql.literal("") : sql`LIMIT ${options.limit}`}
    `.pipe(Effect.flatMap((rows) => Effect.forEach(rows, (row) => decodeRow(session, row))));

  const subtree = (session: SessionId) =>
    Effect.map(
      sql<{ readonly id: SessionId }>`
        WITH RECURSIVE tree(id) AS (
          SELECT id FROM sessions WHERE id = ${session}
          UNION ALL
          SELECT sessions.id FROM sessions JOIN tree ON sessions.parent_id = tree.id
        )
        SELECT id FROM tree
      `,
      (rows) => rows.map(({ id }) => id),
    );

  const sessionOf = (session: SessionId) =>
    Effect.map(
      sql<{ readonly parent: SessionId | null; readonly cwd: string }>`
        SELECT parent_id AS parent, cwd FROM sessions WHERE id = ${session}
      `,
      ([row]): SessionContext["session"] | undefined =>
        row === undefined
          ? undefined
          : { id: session, ...(row.parent === null ? {} : { parent: row.parent }), cwd: row.cwd },
    );

  return {
    createSession: (session: {
      readonly id: SessionId;
      readonly parent?: SessionId;
      readonly cwd: string;
    }) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const { id, parent, cwd } = session;
          const existing = yield* sessionOf(id);
          if (existing !== undefined) {
            if (existing.parent === parent && existing.cwd === cwd) return;
            return yield* new SessionExists({ session: id });
          }
          if (parent !== undefined && !(yield* sessionExists(parent))) {
            return yield* new ParentNotFound({ session: id, parent });
          }
          const at = yield* Clock.currentTimeMillis;
          yield* sql`
            INSERT INTO sessions (id, parent_id, cwd, created_at)
            VALUES (${id}, ${parent ?? null}, ${cwd}, ${at})
          `;
        }),
      ),
    sessionExists,
    transaction: <A, E, R>(effect: Effect.Effect<A, E, R>) => sql.withTransaction(effect),
    send: (session: SessionId, input: Input) =>
      encodeInput(input).pipe(
        Effect.flatMap((data) =>
          Effect.gen(function* () {
            const [first] = yield* sql<{
              readonly seq: Seq;
              readonly text: string;
              readonly sender: string;
            }>`
                SELECT seq, json_extract(data, '$.text') AS text,
                  json_extract(data, '$.from') AS sender
                FROM entries
                WHERE session_id = ${session} AND kind = 'input'
                  AND json_extract(data, '$.id') = ${input.id}
                ORDER BY seq LIMIT 1
              `;
            if (first !== undefined) {
              if (first.text !== input.text || first.sender !== input.from)
                return yield* new InputConflict({ session, input: input.id });
              return { seq: first.seq, duplicate: true };
            }
            const at = yield* Clock.currentTimeMillis;
            const [row] = yield* sql<{ readonly seq: Seq }>`
                INSERT INTO entries (session_id, kind, data, created_at)
                SELECT id, 'input', ${data}, ${at} FROM sessions WHERE id = ${session}
                RETURNING seq
              `;
            if (row === undefined) return yield* new SessionNotFound({ session });
            yield* wakeAfterCommit(session);
            return { seq: row.seq, duplicate: false };
          }),
        ),
      ),
    append: <K extends keyof Appended>(session: SessionId, kind: K, data: Appended[K]["Type"]) =>
      Schema.encodeEffect(Schema.fromJsonString(appended[kind]))(data).pipe(
        Effect.flatMap((json) =>
          Effect.gen(function* () {
            const at = yield* Clock.currentTimeMillis;
            const [row] = yield* sql<{ readonly seq: Seq }>`
              INSERT INTO entries (session_id, kind, data, created_at)
              SELECT id, ${kind}, ${json}, ${at} FROM sessions WHERE id = ${session}
              RETURNING seq
            `;
            if (row === undefined) return yield* new SessionNotFound({ session });
            yield* wakeAfterCommit(session);
            return { seq: row.seq, session, at, kind, data };
          }),
        ),
      ),
    session: sessionOf,
    openRun: (session: SessionId) =>
      Effect.map(
        sql<{ readonly seq: Seq; readonly kind: string }>`
          SELECT seq, kind FROM entries
          WHERE session_id = ${session} AND kind IN ('run-start', 'run-end')
          ORDER BY seq DESC LIMIT 1
        `,
        ([last]): Seq | undefined => (last?.kind === "run-start" ? last.seq : undefined),
      ),
    runState: (run: RunRef) =>
      Effect.map(
        sql<{ readonly seq: Seq; readonly interrupted: number }>`
          SELECT seq, json_extract(data, '$._tag') IS 'Interrupted' AS interrupted FROM entries
          WHERE session_id = ${run.session} AND kind IN ('run-start', 'run-end')
            AND seq >= ${run.runStart}
          ORDER BY seq LIMIT 2
        `,
        ([start, end]): RunState => {
          if (start?.seq !== run.runStart) return "Deleted";
          if (end === undefined) return "Open";
          return end.interrupted === 1 ? "Interrupted" : "Ended";
        },
      ),
    sessionIds: Effect.map(sql<{ readonly id: SessionId }>`SELECT id FROM sessions`, (rows) =>
      rows.map(({ id }) => id),
    ),
    runMarks: (session: SessionId, after: Seq) =>
      Effect.all({
        seen: sql<{ readonly data: string }>`
          SELECT data FROM entries
          WHERE session_id = ${session} AND seq > ${after} AND kind = 'model-result'
          ORDER BY seq DESC LIMIT 1
        `.pipe(
          Effect.flatMap(([last]) =>
            last === undefined
              ? Effect.undefined
              : Effect.map(decodeSeen(last.data), (result) => result.seen),
          ),
        ),
        marks: sql`
          SELECT seq, kind, CASE kind WHEN 'run-end' THEN data END AS runEnd FROM entries
          WHERE session_id = ${session} AND seq > ${after} AND kind IN ('input', 'run-end')
          ORDER BY seq
        `.pipe(Effect.flatMap(decodeMarks)),
      }),
    read,
    fromLastModelResult: (session: SessionId, runStart: Seq) =>
      Effect.flatMap(
        sql<{ readonly seq: Seq }>`
          SELECT seq FROM entries
          WHERE session_id = ${session} AND seq > ${runStart} AND kind = 'model-result'
          ORDER BY seq DESC LIMIT 1
        `,
        ([last]) => (last === undefined ? Effect.succeed([]) : read(session, { from: last.seq })),
      ),
    entriesAfter: (
      after: Seq,
      options: { readonly session: SessionId | undefined; readonly limit: number },
    ) =>
      wakes.whileOpen(
        sql<Row & { readonly session: SessionId }>`
          ${selectEntries}
          WHERE seq > ${after}
          ${options.session === undefined ? sql.literal("") : sql`AND session_id = ${options.session}`}
          ORDER BY seq LIMIT ${options.limit}
        `.pipe(
          Effect.flatMap((rows) => Effect.forEach(rows, (row) => decodeRow(row.session, row))),
        ),
      ),
    wakeUp: wakes.register,
    subtree,
    lineage: (session: SessionId) =>
      Effect.map(
        sql<{ readonly id: SessionId }>`
          WITH RECURSIVE line(id, parent) AS (
            SELECT id, parent_id FROM sessions WHERE id = ${session}
            UNION ALL
            SELECT sessions.id, sessions.parent_id FROM sessions JOIN line ON sessions.id = line.parent
          )
          SELECT id FROM line
        `,
        (rows) => rows.map(({ id }) => id),
      ),
    deleteSession: (session: SessionId) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const deleted = yield* subtree(session);
          yield* sql`DELETE FROM sessions WHERE id = ${session}`;
          return deleted;
        }),
      ),
  };
});

export class Store extends Context.Service<Store>()("@pico/core/Store", { make }) {
  static readonly layer = Layer.effect(this, this.make);
}
