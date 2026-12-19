import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  create,
  indexed,
  read,
  S1,
  said,
  search,
  seqsOf,
  user,
  withHistory,
  write,
} from "../test/history.ts";

const fixture = [
  user("回退到压缩点之前"),
  said("我们可以回退。Then rewind the session."),
  user("rewind 不会删除条目"),
  user("索引的大小是三十七兆"),
  said("建立索引很快，数据库也小"),
  user("库存不足"),
  user("The compactions finished; compaction is done"),
  user("toolsRepl is not the repl"),
  user("toolsRepl only"),
  said("压缩上下文的阈值是百分之七十五"),
  user('NEAR the end (and more) "quoted" *star* -dash AND'),
  user("Rewinding 回退 works"),
  user("上下，文"),
  said("压缩 上下文"),
  user("か\u3099く"),
  user("かく"),
  user("किसान"),
  user("काम"),
  user("가\u302E나"),
  user("가나"),
] as const;

describe("pico/history/search matches words", () => {
  it.effect(
    "answers for one-, two- and five-character Chinese and a mixed query exactly the messages a LIKE scan finds, Latin words as word prefixes",
    () =>
      withHistory(
        Effect.gen(function* () {
          yield* create(S1);
          const [a, b, , d, e, f, g, h, , j, , l, m, n, o, p, q, r, t, u] = yield* write(
            S1,
            fixture,
          );
          yield* indexed(S1, u);
          const found = (query: string) =>
            Effect.map(search({ query, limit: 50 }), (answer) =>
              seqsOf(answer).toSorted((x, y) => x - y),
            );
          expect(yield* found("库")).toEqual([e, f]);
          expect(yield* found("索引")).toEqual([d, e]);
          expect(yield* found("压缩上下文")).toEqual([j]);
          expect(yield* found("上下文")).toEqual([j, n]);
          expect(yield* found("上下，文")).toEqual([m]);
          expect(yield* found("压缩 上下文")).toEqual([j, n]);
          expect(yield* found("Rewinding回退")).toEqual([]);
          expect(yield* found("回退")).toEqual([a, b, l]);
          expect(yield* found("か")).toEqual([o, p]);
          expect(yield* found("か\u3099")).toEqual([o]);
          expect(yield* found("か\u3099く")).toEqual([o]);
          expect(yield* found("क")).toEqual([q, r]);
          expect(yield* found("कि")).toEqual([q]);
          expect(yield* found("सान")).toEqual([q]);
          expect(yield* found("का")).toEqual([r]);
          expect(yield* found("가나")).toEqual([u]);
          expect(yield* found("가\u302E나")).toEqual([t]);
          expect(yield* found("rewind 回退")).toEqual([b, l]);
          expect(yield* found("compaction")).toEqual([g]);
          expect(yield* found("repl")).toEqual([h]);
        }),
      ),
  );

  it.effect(
    "answers a query with quotes, *, -, AND, NEAR and parentheses, none of them an operator, and answers no match for a query of symbols alone",
    () =>
      withHistory(
        Effect.gen(function* () {
          yield* create(S1);
          const seqs = yield* write(S1, fixture);
          const k = seqs[10];
          yield* indexed(S1, seqs[13]);
          const found = (query: string) => Effect.map(search({ query, limit: 50 }), seqsOf);
          for (const query of [
            '"quoted"',
            "*star*",
            "-dash",
            "AND",
            "NEAR(the end)",
            "(and",
            "quoted *",
          ])
            expect([query, yield* found(query)]).toEqual([query, [k]]);
          expect((yield* found('回退"')).toSorted((x, y) => x - y)).toEqual([
            seqs[0],
            seqs[1],
            seqs[11],
          ]);
          expect(yield* search({ query: '" * ( )' })).toEqual({
            hits: [],
            more: false,
            total: 0,
            text: "No match.",
          });
        }),
      ),
  );

  it.effect(
    "answers each hit's snippet with the spans of the words found in it, whole tokens for a word prefix",
    () =>
      withHistory(
        Effect.gen(function* () {
          yield* create(S1);
          const seqs = yield* write(S1, fixture);
          yield* indexed(S1, seqs[13]);
          const { hits } = yield* search({ query: "rewind 回退", sessions: [S1], order: "newest" });
          expect(hits.map(({ snippet, matches }) => ({ snippet, matches }))).toEqual([
            {
              snippet: "Rewinding 回退 works",
              matches: [
                [0, 9],
                [10, 12],
              ],
            },
            {
              snippet: "我们可以回退。Then rewind the session.",
              matches: [
                [4, 6],
                [12, 18],
              ],
            },
          ]);
          const { messages } = yield* read({ session: S1, around: seqs[1], window: 0 });
          expect(messages.map(({ text }) => text)).toEqual([
            "我们可以回退。Then rewind the session.",
          ]);
        }),
      ),
  );
});
