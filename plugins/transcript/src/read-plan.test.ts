import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Sqlite } from "@usepico/sqlite";
import { Seq, type TranscriptApi } from "@usepico/transcript/api";
import { asChat, dataDir, S1 } from "../test/chat.ts";
import { readStatement } from "./entries.ts";

type Range = typeof TranscriptApi.actions.read.input.Type;

const kinds = (...values: [string, ...Array<string>]) =>
  ({ _tag: "In", field: "kind", values }) as const;

describe("read with where In", () => {
  it.effect(
    "finds the seqs in the session-kind-seq index alone and reads only those rows, for one kind or several, either order, with or without bounds",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        yield* asChat(dir, Effect.void);
        const sql = yield* Sqlite.open(`${dir}/transcript.db`, {});
        const accessesOf = (range: Range) =>
          Effect.gen(function* () {
            const [text, params] = (yield* readStatement(sql, range)).compile();
            const plan = yield* sql.unsafe<{ readonly detail: string }>(
              `EXPLAIN QUERY PLAN ${text}`,
              params,
            );
            return plan
              .map(({ detail }) => detail.replace(/ \(.*\)$/, ""))
              .filter((access) => /^(?:SEARCH|SCAN) entries /.test(access));
          });
        const ranges: ReadonlyArray<Range> = [
          { session: S1, where: kinds("rewind"), order: "desc", limit: 1 },
          {
            session: S1,
            where: kinds("run-start", "run-end", "model-result"),
            order: "desc",
            limit: 2,
          },
          { session: S1, where: kinds("run-start", "run-end"), order: "asc", after: Seq.make(7) },
          {
            session: S1,
            where: kinds("input", "model-result"),
            order: "desc",
            before: Seq.make(9),
            limit: 50,
          },
        ];
        const used = yield* Effect.forEach(ranges, accessesOf);
        expect(used).toStrictEqual(
          ranges.map(() => [
            "SEARCH entries USING INTEGER PRIMARY KEY",
            "SEARCH entries USING COVERING INDEX entries_session_kind_seq",
          ]),
        );
      }).pipe(Effect.scoped),
  );
});
