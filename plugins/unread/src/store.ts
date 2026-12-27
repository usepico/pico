import * as Effect from "effect/Effect";
import { Sqlite } from "@usepico/sqlite";
import { Seq, type SessionId } from "@usepico/transcript/api";
import tables from "./migrations/0001-unread.ts";

export const openStore = (dir: string) =>
  Effect.gen(function* () {
    const sql = yield* Sqlite.open(`${dir}/unread.db`, { "0001_unread": tables });
    return {
      positions: Effect.map(
        sql<{ readonly session: SessionId; readonly through: Seq }>`
          SELECT session, through FROM positions
        `,
        (rows) => new Map(rows.map(({ session, through }) => [session, through])),
      ),
      origin: (first: Seq) =>
        Effect.gen(function* () {
          yield* sql`
            INSERT INTO origin (seq) SELECT ${first} WHERE NOT EXISTS (SELECT 1 FROM origin)
          `;
          const [row] = yield* sql<{ readonly seq: number }>`SELECT seq FROM origin`;
          return Seq.make(row?.seq ?? first);
        }),
      move: (session: SessionId, through: Seq) =>
        Effect.map(
          sql<{ readonly through: Seq }>`
            INSERT INTO positions (session, through) VALUES (${session}, ${through})
            ON CONFLICT (session) DO UPDATE SET through = MAX(through, excluded.through)
            RETURNING through
          `,
          ([row]) => row?.through ?? through,
        ),
      drop: (session: SessionId) => sql`DELETE FROM positions WHERE session = ${session}`,
      keepOnly: (sessions: ReadonlyArray<SessionId>) =>
        Effect.map(
          sql<{ readonly session: SessionId }>`
            DELETE FROM positions
            WHERE session NOT IN (SELECT value FROM json_each(${JSON.stringify(sessions)}))
            RETURNING session
          `,
          (rows) => rows.map(({ session }) => session),
        ),
    };
  });
