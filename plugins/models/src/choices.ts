import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type { ModelRef, SessionId } from "@pico/plugin-api";
import choicesTable from "./migrations/0001-choices.ts";

export const migrations = { "0001_choices": choicesTable };

interface Row {
  readonly provider: string;
  readonly model: string;
  readonly effort: string | null;
}

const refOf = ({ provider, model, effort }: Row): ModelRef =>
  effort === null ? { provider, model } : { provider, model, effort };

export const choices = (sql: SqlClient.SqlClient) => {
  const read = (session: SessionId) =>
    sql<Row>`SELECT provider, model, effort FROM choices WHERE session = ${session}`;
  return {
    of: (session: SessionId, first: ModelRef) =>
      Effect.gen(function* () {
        const [stored] = yield* read(session);
        if (stored !== undefined) return refOf(stored);
        yield* sql`INSERT INTO choices (session, provider, model, effort)
          VALUES (${session}, ${first.provider}, ${first.model}, ${first.effort ?? null})
          ON CONFLICT (session) DO NOTHING`;
        const [kept] = yield* read(session);
        return kept === undefined ? first : refOf(kept);
      }),
    choose: (session: SessionId, model: ModelRef) =>
      sql`INSERT INTO choices (session, provider, model, effort)
        VALUES (${session}, ${model.provider}, ${model.model}, ${model.effort ?? null})
        ON CONFLICT (session) DO UPDATE SET
          provider = excluded.provider, model = excluded.model, effort = excluded.effort`.pipe(
        Effect.asVoid,
      ),
  };
};
