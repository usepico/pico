import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scheduler from "effect/Scheduler";
import { Actions } from "@pico/kernel-api";
import { type SessionId, TranscriptApi } from "@pico/plugin-transcript/api";
import { asChat, dataDir, S1, written } from "../test/chat.ts";

const { create, read } = TranscriptApi.actions;

const writeMany = (count: number) =>
  Effect.forEach(
    Array.from({ length: count }, (_, n) => n + 1),
    (n) => Effect.map(written(S1, [{ kind: "input", data: n }]), ([seq]) => seq),
  );

const seqsOf = (entries: ReadonlyArray<{ readonly seq: number }>) => entries.map(({ seq }) => seq);

describe("read", () => {
  it.effect(
    "takes after and before as exclusive bounds, and with order desc and a limit answers the newest first",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const { seqs, between, newest } = yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w" });
            const seqs = yield* writeMany(5);
            const [, s2, , , s5] = seqs;
            if (s2 === undefined || s5 === undefined)
              return yield* Effect.die("five writes, five seqs");
            return {
              seqs,
              between: yield* Actions.call(read, { session: S1, after: s2, before: s5 }),
              newest: yield* Actions.call(read, { session: S1, order: "desc", limit: 2 }),
            };
          }),
        );
        const [, , s3, s4, s5] = seqs;
        expect(seqsOf(between.entries)).toStrictEqual([s3, s4]);
        expect(seqsOf(newest.entries)).toStrictEqual([s5, s4]);
      }).pipe(Effect.scoped),
  );

  it.effect("answers the oldest 100 entries, oldest first, when given no bounds", () =>
    Effect.gen(function* () {
      const dir = yield* dataDir;
      const { seqs, all } = yield* asChat(
        dir,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w" });
          return {
            seqs: yield* writeMany(101),
            all: yield* Actions.call(read, { session: S1 }),
          };
        }),
      );
      expect(seqsOf(all.entries)).toStrictEqual(seqs.slice(0, 100));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "with where In keeps the entries whose kind is listed, together with after, before, order and limit, and last stays the session's newest seq",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const { seqs, reads } = yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w" });
            const seqs = yield* written(S1, [
              { kind: "input", data: "1" },
              { kind: "run-start", data: {} },
              { kind: "model-result", data: {} },
              { kind: "run-end", data: {} },
              { kind: "input", data: "2" },
            ]);
            const [s1, , , , s5] = seqs;
            if (s1 === undefined || s5 === undefined)
              return yield* Effect.die("five entries, five seqs");
            const marks = { _tag: "In", field: "kind", values: ["run-start", "run-end"] } as const;
            const reads = yield* Effect.all([
              Actions.call(read, { session: S1, where: marks, order: "desc", limit: 1 }),
              Actions.call(read, {
                session: S1,
                where: { _tag: "In", field: "kind", values: ["input"] },
              }),
              Actions.call(read, {
                session: S1,
                after: s1,
                before: s5,
                where: { _tag: "In", field: "kind", values: ["input", "run-end"] },
              }),
              Actions.call(read, {
                session: S1,
                where: { _tag: "In", field: "kind", values: ["resume"] },
              }),
            ]);
            return { seqs, reads };
          }),
        );
        const [s1, , , s4, s5] = seqs;
        expect(reads.map(({ entries, last }) => [seqsOf(entries), last])).toStrictEqual([
          [[s4], s5],
          [[s1, s5], s5],
          [[s4], s5],
          [[], s5],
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
        expect(reasons).toStrictEqual(["Invalid", "Invalid", "Invalid", "Invalid", "Invalid"]);
      }).pipe(Effect.scoped),
  );
  it.effect("with where In takes more kinds than SQLite binds parameters in one statement", () =>
    Effect.gen(function* () {
      const dir = yield* dataDir;
      const { seqs, answer } = yield* asChat(
        dir,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w" });
          const seqs = yield* written(S1, [
            { kind: "input", data: 1 },
            { kind: "run-start", data: {} },
            { kind: "kind-500000", data: 2 },
          ]);
          const kinds = Array.from({ length: 500_001 }, (_, i) => `kind-${i}`);
          const answer = yield* Actions.call(read, {
            session: S1,
            where: { _tag: "In", field: "kind", values: ["input", ...kinds] },
          });
          return { seqs, answer };
        }),
      );
      const [s1, , s3] = seqs;
      expect([seqsOf(answer.entries), answer.last]).toStrictEqual([[s1, s3], s3]);
    }).pipe(Effect.scoped),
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
