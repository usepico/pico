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

const accessesOf = (ranges: ReadonlyArray<typeof read.input.Type>) =>
  Effect.gen(function* () {
    const dir = yield* dataDir;
    const sent = yield* asChat(
      dir,
      Effect.forEach(ranges, (range) => sentBy(Actions.call(read, range))),
    );
    const sql = yield* Sqlite.open(`${dir}/transcript.db`, {});
    return yield* Effect.forEach(sent, (texts) =>
      Effect.forEach(
        texts.filter((text) => text.includes("created_at AS at")),
        (text) =>
          Effect.map(
            sql.unsafe<{ readonly detail: string }>(`EXPLAIN QUERY PLAN ${text}`),
            (plan) =>
              plan
                .map(({ detail }) => detail.replace(/ \(.*\)$/, ""))
                .filter((access) => /^(?:SEARCH|SCAN) entries |TEMP B-TREE/.test(access)),
          ),
      ),
    );
  });

const absent = (count: number) => Array.from({ length: count }, (_, i) => `absent-${i}`);

describe("read with where In", () => {
  it.effect(
    "reads each kind from the session-kind-seq index in seq order with no sort, for one kind or up to 16, either order, with or without bounds",
    () =>
      Effect.gen(function* () {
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
          { session: S1, where: kinds("model-result", ...absent(15)), order: "desc", limit: 50 },
        ];
        expect(yield* accessesOf(ranges)).toStrictEqual(
          ranges.map(({ where }) => [
            where?.values.map(() => "SEARCH entries USING INDEX entries_session_kind_seq"),
          ]),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "past 16 kinds finds the seqs in the session-kind-seq index alone, sorts only those, and reads the rows they name",
    () =>
      Effect.gen(function* () {
        const ranges: ReadonlyArray<typeof read.input.Type> = [
          { session: S1, where: kinds("model-result", ...absent(16)), order: "desc", limit: 50 },
          {
            session: S1,
            where: kinds("run-start", "run-end", ...absent(15)),
            after: Seq.make(7),
            before: Seq.make(90),
          },
        ];
        expect(yield* accessesOf(ranges)).toStrictEqual(
          ranges.map(() => [
            [
              "SEARCH entries USING INTEGER PRIMARY KEY",
              "SEARCH entries USING COVERING INDEX entries_session_kind_seq",
              "USE TEMP B-TREE FOR ORDER BY",
            ],
          ]),
        );
      }).pipe(Effect.scoped),
  );
});
