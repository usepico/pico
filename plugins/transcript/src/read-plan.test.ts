import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Tracer from "effect/Tracer";
import { Actions } from "@usepico/kernel-api";
import { Sqlite } from "@usepico/sqlite";
import { Seq, TranscriptApi } from "@usepico/transcript/api";
import { asChat, dataDir, S1 } from "../test/chat.ts";

const { read } = TranscriptApi.actions;

const kinds = (...values: [string, ...Array<string>]) =>
  ({ _tag: "In", field: "kind", values }) as const;

const sentBy = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const spans: Array<Tracer.NativeSpan> = [];
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options);
        spans.push(span);
        return span;
      },
    });
    yield* Effect.withTracer(effect, tracer);
    return spans.flatMap((span) => {
      const text = span.attributes.get("db.query.text");
      return typeof text === "string" ? [text] : [];
    });
  });

describe("read with where In", () => {
  it.effect(
    "finds the seqs in the session-kind-seq index alone and reads only those rows, for one kind or several, either order, with or without bounds",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const ranges: ReadonlyArray<typeof read.input.Type> = [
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
        const sent = yield* asChat(
          dir,
          Effect.forEach(ranges, (range) => sentBy(Actions.call(read, range))),
        );
        const sql = yield* Sqlite.open(`${dir}/transcript.db`, {});
        const accesses = yield* Effect.forEach(sent, (texts) =>
          Effect.forEach(
            texts.filter((text) => text.includes("json_each")),
            (text) =>
              Effect.map(
                sql.unsafe<{ readonly detail: string }>(`EXPLAIN QUERY PLAN ${text}`),
                (plan) =>
                  plan
                    .map(({ detail }) => detail.replace(/ \(.*\)$/, ""))
                    .filter((access) => /^(?:SEARCH|SCAN) entries /.test(access)),
              ),
          ),
        );
        expect(accesses).toStrictEqual(
          ranges.map(() => [
            [
              "SEARCH entries USING INTEGER PRIMARY KEY",
              "SEARCH entries USING COVERING INDEX entries_session_kind_seq",
            ],
          ]),
        );
      }).pipe(Effect.scoped),
  );
});
