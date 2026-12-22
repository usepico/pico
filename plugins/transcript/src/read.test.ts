import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scheduler from "effect/Scheduler";
import * as TestClock from "effect/testing/TestClock";
import { Actions } from "@usepico/kernel-api";
import { Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { asChat, dataDir, S1, S2, written } from "../test/chat.ts";

const { create, read } = TranscriptApi.actions;

type Range = typeof read.input.Type;

describe("read", () => {
  it.effect(
    "answers, for each where, order, limit and bound, the entries a filter of the session's entries would, the oldest 100 by default, and last at the session's newest entry, while another session's entries interleave",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const cycle = [
          "input",
          "run-start",
          "model-result",
          "tool-result",
          "model-result",
          "run-end",
        ];
        const inputs = Array.from({ length: 200 }, (_, n) => ({
          session: n % 5 === 1 ? S2 : S1,
          kind: n === 20 || n === 46 ? "rewind" : (cycle[n % cycle.length] ?? "input"),
          key: n % 4 === 0 ? `key-${n}` : null,
          data: { n },
          at: 1_000 + n,
        }));
        const kinds = (...values: [string, ...Array<string>]) =>
          ({ _tag: "In", field: "kind", values }) as const;
        const { stored, answers, ranges } = yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w" });
            yield* Actions.call(create, { id: S2, cwd: "/tmp/w" });
            const stored = yield* Effect.forEach(inputs, ({ session, kind, key, data, at }) =>
              Effect.gen(function* () {
                yield* TestClock.setTime(at);
                const [seq] = yield* written(session, [
                  key === null ? { kind, data } : { kind, key, data },
                ]);
                return { seq: seq ?? Seq.make(0), session, at, kind, key, data };
              }),
            );
            const at = (n: number) => stored[n]?.seq ?? Seq.make(0);
            const ranges: ReadonlyArray<Range> = [
              { session: S1 },
              { session: S1, after: at(2), before: at(12) },
              { session: S1, order: "desc", limit: 2 },
              { session: S1, where: kinds("rewind"), order: "desc", limit: 1 },
              { session: S1, where: kinds("aside"), order: "desc", limit: 1 },
              {
                session: S1,
                where: kinds("run-start", "run-end", "model-result"),
                order: "desc",
                limit: 2,
              },
              {
                session: S1,
                where: kinds("run-start", "run-end", "model-result"),
                after: at(30),
                limit: 7,
              },
              { session: S1, where: kinds("model-result"), order: "desc", limit: 5 },
              { session: S1, where: kinds("model-result"), order: "desc", limit: 50 },
              { session: S1, where: kinds("run-start", "run-end"), after: at(24) },
              { session: S1, where: kinds("input", "rewind"), order: "desc", before: at(33) },
              {
                session: S1,
                where: kinds("tool-result", "model-result"),
                after: at(9),
                before: at(42),
                limit: 4,
              },
              {
                session: S1,
                where: kinds("input", "run-end", "input"),
                order: "desc",
                limit: 3,
              },
              {
                session: S1,
                where: kinds(
                  "rewind",
                  "input",
                  ...Array.from({ length: 16 }, (_, i) => `absent-${i}`),
                ),
                order: "desc",
                limit: 4,
              },
              {
                session: S1,
                where: kinds(
                  "model-result",
                  "run-end",
                  ...Array.from({ length: 15 }, (_, i) => `absent-${i}`),
                ),
                order: "desc",
                before: at(150),
                limit: 30,
              },
              { session: S2, where: kinds("run-start", "rewind", "input") },
            ];
            const answers = yield* Effect.forEach(ranges, (range) => Actions.call(read, range));
            return { stored, answers, ranges };
          }),
        );
        const expected = ranges.map(({ session, where, order, after, before, limit }) => {
          const kept = stored.filter(
            (entry) =>
              entry.session === session &&
              (where?.values.includes(entry.kind) ?? true) &&
              (after === undefined || entry.seq > after) &&
              (before === undefined || entry.seq < before),
          );
          const ordered = order === "desc" ? kept.toReversed() : kept;
          return {
            entries: ordered.slice(0, limit ?? 100),
            last: stored.findLast((entry) => entry.session === session)?.seq,
          };
        });
        expect(answers).toStrictEqual(expected);
        expect(expected.map(({ entries }) => entries.length)).toStrictEqual([
          100, 7, 2, 1, 0, 2, 7, 5, 50, 47, 6, 4, 3, 4, 30, 15,
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "rejects a limit below 1, a session id that is not a ULID, and a where with no values or another field as invalid",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const reasons = yield* asChat(
          dir,
          Effect.forEach(
            [
              { session: S1, limit: 0 },
              { session: S1, limit: -1 },
              { session: "S1" as SessionId },
              { session: `x${S1}` as SessionId },
              { session: `${S1}x` as SessionId },
              { session: S1, where: { _tag: "In", field: "kind", values: [] } },
              { session: S1, where: { _tag: "In", field: "data", values: ["input"] } },
            ] as unknown as ReadonlyArray<typeof read.input.Type>,
            (input) =>
              Effect.map(Effect.exit(Actions.call(read, input)), (exit) =>
                Exit.isFailure(exit)
                  ? Cause.findErrorOption(exit.cause).pipe((error) =>
                      error._tag === "Some" ? error.value.reason._tag : "a defect",
                    )
                  : "read",
              ),
          ),
        );
        expect(reasons).toStrictEqual(Array(7).fill("Invalid"));
      }).pipe(Effect.scoped),
  );
  it.effect(
    "with where In takes more kinds than SQLite binds parameters in one statement",
    () =>
      Effect.gen(function* () {
        const { seqs, answer } = yield* asChat(
          yield* dataDir,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w" });
            const seqs = yield* written(S1, [
              { kind: "input", data: 1 },
              { kind: "run-start", data: {} },
              { kind: "kind-600000", data: 2 },
            ]);
            // SQLite seeks the kind index once per kind; ascending kinds halve the seek time.
            const kinds = Array.from({ length: 500_001 }, (_, i) => `kind-${100_000 + i}`);
            const answer = yield* Actions.call(read, {
              session: S1,
              where: { _tag: "In", field: "kind", values: ["input", ...kinds] },
            });
            return { seqs, answer };
          }),
        );
        const [s1, , s3] = seqs;
        expect([answer.entries.map(({ seq }) => seq), answer.last]).toStrictEqual([[s1, s3], s3]);
      }).pipe(Effect.scoped),
    15_000, // p95 2958 ms under 5 hogs (N=20): SQLite's per-kind seeks and jsonForm's per-item copy
  );
  it.effect(
    "answers entries and last as of one moment, even while a write lands during the read",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const answers = yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w" });
            yield* written(S1, [{ kind: "input", data: 1 }]);
            const [answer] = yield* Effect.all(
              [Actions.call(read, { session: S1 }), written(S1, [{ kind: "input", data: 2 }])],
              { concurrency: "unbounded" },
            ).pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, 1));
            return answer;
          }),
        );
        expect(answers.last).toBe(answers.entries.at(-1)?.seq);
      }).pipe(Effect.scoped),
  );
});
