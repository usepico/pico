import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Tracer from "effect/Tracer";
import * as TestClock from "effect/testing/TestClock";
import { Actions } from "@usepico/kernel-api";
import { Sqlite } from "@usepico/sqlite";
import { Seq, TranscriptApi } from "@usepico/transcript/api";
import { asChat, dataDir, S1, S2, written } from "../test/chat.ts";

const { create, across, delete: remove } = TranscriptApi.actions;

describe("across", () => {
  it.effect(
    "answers the entries of one kind from every session in seq order with each session's cwd, after a seq, at most limit of them, and none once nothing follows",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const { all, pages, none, afterDelete } = yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/work/one" });
            yield* Actions.call(create, { id: S2, cwd: "/work/two" });
            yield* TestClock.setTime(7_000);
            yield* written(S1, [{ kind: "input", data: { n: 0 } }]);
            yield* written(S1, [{ kind: "completion", data: { n: 1 } }]);
            yield* written(S2, [{ kind: "tool-result", data: { n: 2 } }]);
            yield* written(S2, [{ kind: "completion", data: { n: 3 } }]);
            const [c] = yield* written(S1, [{ kind: "completion", data: { n: 4 } }]);
            const read = (after: number, limit = 100) =>
              Actions.call(across, {
                kind: "completion",
                after: Seq.make(after),
                limit,
              });
            const all = yield* read(0);
            const first = yield* read(0, 1);
            const second = yield* read(first[0]?.seq ?? 0, 2);
            const none = yield* read(c ?? 0);
            yield* Actions.call(remove, { session: S2 });
            const afterDelete = yield* read(0);
            return { all, pages: [first, second], none, afterDelete };
          }),
        );
        expect(
          all.map(({ session, cwd, kind, data, at }) => [session, cwd, kind, data, at]),
        ).toStrictEqual([
          [S1, "/work/one", "completion", { n: 1 }, 7_000],
          [S2, "/work/two", "completion", { n: 3 }, 7_000],
          [S1, "/work/one", "completion", { n: 4 }, 7_000],
        ]);
        expect(pages.map((page) => page.map(({ data }) => data))).toStrictEqual([
          [{ n: 1 }],
          [{ n: 3 }, { n: 4 }],
        ]);
        expect(none).toStrictEqual([]);
        expect(afterDelete.map(({ data }) => data)).toStrictEqual([{ n: 1 }, { n: 4 }]);
      }).pipe(Effect.scoped),
  );

  it.effect("finds the entries of a kind after a seq by the kind-seq index", () =>
    Effect.gen(function* () {
      const dir = yield* dataDir;
      const sent = yield* asChat(
        dir,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/work/one" });
          const spans: Array<Tracer.NativeSpan> = [];
          const tracer = Tracer.make({
            span: (options) => {
              const span = new Tracer.NativeSpan(options);
              spans.push(span);
              return span;
            },
          });
          yield* Effect.withTracer(
            Actions.call(across, { kind: "completion", after: Seq.make(0), limit: 10 }),
            tracer,
          );
          return spans.flatMap((span) => {
            const text = span.attributes.get("db.query.text");
            return typeof text === "string" && text.includes("e.kind") ? [text] : [];
          });
        }),
      );
      const sql = yield* Sqlite.open(`${dir}/transcript.db`, {});
      const plan = yield* Effect.forEach(sent, (text) =>
        sql.unsafe<{ readonly detail: string }>(`EXPLAIN QUERY PLAN ${text}`),
      );
      expect(plan.flat().map(({ detail }) => detail.replace(/ \(.*\)$/, ""))).toContain(
        "SEARCH e USING INDEX entries_kind_seq",
      );
    }).pipe(Effect.scoped),
  );
});
