import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  create,
  indexed,
  S1,
  S2,
  S3,
  said,
  search,
  seqsOf,
  user,
  withHistory,
  write,
} from "../test/history.ts";

const seeded = Effect.gen(function* () {
  for (const session of [S1, S2, S3]) yield* create(session);
  const [a1, a2, a3] = yield* write(S1, [
    user("wren"),
    said("a long reply in which a wren is only one word among many other words that dilute it"),
    user("another wren, newest of the three"),
  ]);
  const [b1] = yield* write(S2, [said("a wren, once")]);
  const [c1, c2] = yield* write(S3, [user("wren"), user("wren wren")]);
  yield* indexed(S3, c2);
  return { a1, a2, a3, b1, c1, c2 };
});

describe("pico/history/search with onePerSession", () => {
  it.effect(
    "answers each session once with its newest match under order newest, and counts sessions in total, more, offset and limit",
    () =>
      withHistory(
        Effect.gen(function* () {
          const { a3, b1, c2 } = yield* seeded;
          const all = yield* search({ query: "wren", order: "newest", onePerSession: true });
          expect(seqsOf(all)).toEqual([c2, b1, a3].toSorted((x, y) => y - x));
          expect(all.total).toBe(3);
          expect(all.more).toBe(false);
          expect(all.text).toMatch(/^Sessions 1-3 of 3, newest match of each first\. /u);

          const first = yield* search({
            query: "wren",
            order: "newest",
            onePerSession: true,
            limit: 2,
          });
          expect(first.hits).toHaveLength(2);
          expect(first.more).toBe(true);
          expect(first.total).toBe(3);
          expect(first.text).toMatch(
            /^Sessions 1-2 of 3, newest match of each first\. offset: 2 shows the next ones\. /u,
          );
          const second = yield* search({
            query: "wren",
            order: "newest",
            onePerSession: true,
            limit: 2,
            offset: 2,
          });
          expect(second.hits).toHaveLength(1);
          expect(second.more).toBe(false);
          expect([...seqsOf(first), ...seqsOf(second)]).toEqual(seqsOf(all));
          const beyond = yield* search({
            query: "wren",
            onePerSession: true,
            offset: 5,
          });
          expect(beyond).toMatchObject({ hits: [], more: false, total: 3 });
          expect(beyond.text).toBe("No session after the first 5; there are 3.");
        }),
      ),
  );

  it.effect(
    "answers the best match of each session under order relevance, ordering the sessions by it",
    () =>
      withHistory(
        Effect.gen(function* () {
          const { a1 } = yield* seeded;
          const found = yield* search({ query: "wren", onePerSession: true });
          const plain = yield* search({ query: "wren", limit: 50 });
          const bestOfEach = new Map<string, number>();
          for (const hit of plain.hits)
            if (!bestOfEach.has(hit.session)) bestOfEach.set(hit.session, hit.seq);
          expect(found.hits.map(({ session, seq }) => [session, seq])).toEqual([
            ...bestOfEach,
          ]);
          expect(found.hits.find(({ session }) => session === S1)?.seq).toBe(a1);
          expect(found.total).toBe(3);
          expect(found.text).toMatch(/^Sessions 1-3 of 3, best match of each first\. /u);
        }),
      ),
  );

  it.effect(
    "leaves the answer as it was without the input or with false, several hits for one session included, and honors sessions and exceptSessions",
    () =>
      withHistory(
        Effect.gen(function* () {
          yield* seeded;
          const plain = yield* search({ query: "wren", order: "newest", limit: 50 });
          expect(plain.total).toBe(6);
          expect(plain.text).toMatch(/^Matches 1-6 of 6, newest first\. /u);
          expect(yield* search({ query: "wren", order: "newest", limit: 50, onePerSession: false })).toEqual(plain);
          const some = yield* search({
            query: "wren",
            order: "newest",
            onePerSession: true,
            sessions: [S1, S2],
          });
          expect(some.total).toBe(2);
          const except = yield* search({
            query: "wren",
            order: "newest",
            onePerSession: true,
            exceptSessions: [S1],
          });
          expect(except.hits.map(({ session }) => session)).not.toContain(S1);
          expect(except.total).toBe(2);
          expect(yield* search({ query: "  ", onePerSession: true })).toMatchObject({
            hits: [],
            total: 0,
            text: "No match.",
          });
        }),
      ),
  );
});
