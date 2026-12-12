import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scheduler from "effect/Scheduler";
import * as Schema from "effect/Schema";
import { Actions, type ActionFailed, Kernel } from "@pico/kernel-api";
import { TranscriptApi } from "@pico/plugin-transcript/api";
import { asChat, dataDir, S1, S2, S9, written } from "../test/chat.ts";

const { create, read, write } = TranscriptApi.actions;

const noSend: "send" extends keyof typeof TranscriptApi.actions ? false : true = true;

const both = Effect.all([
  Actions.call(create, { id: S1, cwd: "/tmp/w" }),
  Actions.call(create, { id: S2, cwd: "/tmp/w" }),
]);

const reasonOf = <A>(exit: Exit.Exit<A, ActionFailed>) =>
  Exit.isFailure(exit)
    ? Cause.findErrorOption(exit.cause).pipe((error) =>
        error._tag === "Some" ? error.value.reason._tag : "a defect",
      )
    : exit.value;

const opening = [
  { kind: "input", key: "I1", data: { text: "打印机打印不了" } },
  { kind: "run-start", data: {} },
] as const;

describe("write", () => {
  it.effect("is the only writing action: send is no action of pico/transcript", () =>
    Effect.gen(function* () {
      const dir = yield* dataDir;
      const outcome = yield* asChat(
        dir,
        Kernel.call("pico/transcript/send", { session: S1, id: S1, text: "hi" }),
      );
      expect(noSend).toBe(true);
      expect(outcome).toStrictEqual({
        _tag: "Failure",
        code: "invalid",
        message: "action pico/transcript/send not found: no plugin that is on defines it",
      });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "writes the entries of one call in their order with rising seqs, and read returns each with its kind, key and data, and last at the newest",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const { answer, after } = yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* both;
            return {
              answer: yield* Actions.call(write, {
                session: S1,
                entries: opening,
                expect: { last: null },
              }),
              after: yield* Actions.call(read, { session: S1 }),
            };
          }),
        );
        const [a, b] = answer._tag === "Written" ? answer.seqs : [];
        expect(answer).toStrictEqual({ _tag: "Written", seqs: [a, b] });
        expect(a !== undefined && b !== undefined && a < b).toBe(true);
        expect(after).toStrictEqual({
          entries: [
            {
              seq: a,
              session: S1,
              at: expect.any(Number),
              kind: "input",
              key: "I1",
              data: { text: "打印机打印不了" },
            },
            { seq: b, session: S1, at: expect.any(Number), kind: "run-start", key: null, data: {} },
          ],
          last: b,
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers Duplicate with the key and its seq when the session holds the key, whatever expect says, and writes nothing",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const { seqs, again, after } = yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* both;
            const seqs = yield* written(S1, opening);
            const again = yield* Effect.forEach(
              [{ expect: { last: null } }, { expect: { last: seqs[1] ?? null } }, {}],
              (condition) => Actions.call(write, { session: S1, entries: opening, ...condition }),
            );
            return { seqs, again, after: yield* Actions.call(read, { session: S1 }) };
          }),
        );
        const duplicate = { _tag: "Duplicate", key: "I1", seq: seqs[0] };
        expect(again).toStrictEqual([duplicate, duplicate, duplicate]);
        expect(after.entries.map(({ seq }) => seq)).toStrictEqual(seqs);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "with expect, writes only while the seq of the session's newest entry of any kind equals expect.last, and otherwise answers Conflict with that seq, writing nothing",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const { seqs, answers, after, empty } = yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* both;
            const seqs = yield* written(S1, opening);
            const [a, b] = seqs;
            if (a === undefined || b === undefined) return yield* Effect.die("two seqs");
            const x = [{ kind: "x", data: 1 }] as const;
            const answers = [
              yield* Actions.call(write, { session: S1, entries: x, expect: { last: a } }),
              yield* Actions.call(write, { session: S1, entries: x, expect: { last: null } }),
              yield* Actions.call(read, { session: S1 }),
              yield* Actions.call(write, { session: S1, entries: x, expect: { last: b } }),
              yield* Actions.call(write, {
                session: S1,
                entries: [{ kind: "run-end", data: {} }],
                expect: { last: b },
              }),
              yield* Actions.call(write, { session: S1, entries: x }),
            ];
            return {
              seqs,
              answers,
              after: yield* Actions.call(read, { session: S1 }),
              empty: yield* Actions.call(write, {
                session: S2,
                entries: x,
                expect: { last: a },
              }),
            };
          }),
        );
        const [, b] = seqs;
        const [c, d] = after.entries.slice(2).map(({ seq }) => seq);
        expect(answers).toStrictEqual([
          { _tag: "Conflict", last: b },
          { _tag: "Conflict", last: b },
          { entries: expect.any(Array), last: b },
          { _tag: "Written", seqs: [c] },
          { _tag: "Conflict", last: c },
          { _tag: "Written", seqs: [d] },
        ]);
        expect(after.entries.map(({ kind }) => kind)).toStrictEqual([
          "input",
          "run-start",
          "x",
          "x",
        ]);
        expect(empty).toStrictEqual({ _tag: "Conflict", last: null });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers NoSession for a session that does not exist, which read answers as no entries and last null",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const answers = yield* asChat(
          dir,
          Effect.all([
            Actions.call(write, { session: S9, entries: opening }),
            Actions.call(write, { session: S9, entries: opening, expect: { last: null } }),
            Actions.call(read, { session: S9 }),
          ]),
        );
        expect(answers).toStrictEqual([
          { _tag: "NoSession" },
          { _tag: "NoSession" },
          { entries: [], last: null },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "writes none of the entries when one holds a key the session has, and its Duplicate names the first such entry in the order given",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const { seqs, answers, keys } = yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* both;
            const seqs = yield* written(S1, [
              { kind: "input", key: "I1", data: 1 },
              { kind: "input", key: "R1", data: 2 },
            ]);
            const answers = yield* Effect.all([
              Actions.call(write, {
                session: S1,
                entries: [
                  { kind: "x", key: "K", data: 1 },
                  { kind: "y", key: "I1", data: 2 },
                ],
              }),
              Actions.call(write, {
                session: S1,
                entries: [
                  { kind: "x", key: "K", data: 1 },
                  { kind: "y", key: "R1", data: 2 },
                  { kind: "z", key: "I1", data: 3 },
                ],
              }),
            ]);
            const { entries } = yield* Actions.call(read, { session: S1 });
            return { seqs, answers, keys: entries.map(({ key }) => key) };
          }),
        );
        const [a, b] = seqs;
        expect(answers).toStrictEqual([
          { _tag: "Duplicate", key: "I1", seq: a },
          { _tag: "Duplicate", key: "R1", seq: b },
        ]);
        expect(keys).toStrictEqual(["I1", "R1"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "rejects as invalid, writing nothing, entries that share a key, an empty kind or key, a kind or key with a lone surrogate, and an empty list",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const { reasons, after } = yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* both;
            const reasons = yield* Effect.forEach(
              [
                [
                  { kind: "x", key: "K2", data: 1 },
                  { kind: "y", key: "K2", data: 2 },
                ],
                [{ kind: "", data: 1 }],
                [{ kind: "x", key: "", data: 1 }],
                [{ kind: "\ud800", data: 1 }],
                [{ kind: "x", key: "a\udc00", data: 1 }],
                [],
              ] as const,
              (entries) =>
                Effect.map(
                  Effect.exit(
                    Actions.call(write, {
                      session: S1,
                      entries: entries as unknown as typeof opening,
                    }),
                  ),
                  reasonOf,
                ),
            );
            return { reasons, after: yield* Actions.call(read, { session: S1 }) };
          }),
        );
        expect(reasons).toStrictEqual([
          "Invalid",
          "Invalid",
          "Invalid",
          "Invalid",
          "Invalid",
          "Invalid",
        ]);
        expect(after).toStrictEqual({ entries: [], last: null });
      }).pipe(Effect.scoped),
  );

  it.effect("answers Written for a key that only another session holds", () =>
    Effect.gen(function* () {
      const dir = yield* dataDir;
      const { other, keys } = yield* asChat(
        dir,
        Effect.gen(function* () {
          yield* both;
          yield* written(S1, opening);
          const other = yield* Actions.call(write, {
            session: S2,
            entries: [{ kind: "input", key: "I1", data: 2 }],
          });
          const { entries } = yield* Actions.call(read, { session: S2 });
          return { other, keys: entries.map(({ seq, key }) => [seq, key]) };
        }),
      );
      const seq = other._tag === "Written" ? other.seqs[0] : undefined;
      expect(other).toStrictEqual({ _tag: "Written", seqs: [seq] });
      expect(keys).toStrictEqual([[seq, "I1"]]);
    }).pipe(Effect.scoped),
  );

  it.effect("stores any JSON value as data and read returns it equal", () =>
    Effect.gen(function* () {
      const dir = yield* dataDir;
      const values: readonly [Schema.Json, ...Array<Schema.Json>] = [
        { text: "打印机", parts: [[1, 2], [{ ok: false }], []], none: null },
        "plain text",
        "lone \ud800 surrogate",
        -12.5,
        null,
        true,
      ];
      const data = yield* asChat(
        dir,
        Effect.gen(function* () {
          yield* both;
          yield* written(
            S1,
            Arr.map(values, (data) => ({ kind: "value", data })),
          );
          const { entries } = yield* Actions.call(read, { session: S1 });
          return entries.map(({ data }) => data);
        }),
      );
      expect(data).toStrictEqual(values);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "lets one of two concurrent writes with the same expect.last through, and answers the other Conflict with the winner's seq",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const { answers, after } = yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* both;
            const [, last] = yield* written(S1, opening);
            const gate = yield* Deferred.make<void>();
            const attempt = (kind: string) =>
              Effect.andThen(
                Deferred.await(gate),
                Actions.call(write, {
                  session: S1,
                  entries: [{ kind, data: kind }],
                  expect: { last: last ?? null },
                }),
              );
            const [answers] = yield* Effect.all(
              [
                Effect.all([attempt("a"), attempt("b")], { concurrency: "unbounded" }),
                Deferred.succeed(gate, undefined),
              ],
              { concurrency: "unbounded" },
            ).pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, 1));
            return { answers, after: yield* Actions.call(read, { session: S1 }) };
          }),
        );
        const winner = after.entries[2]?.seq;
        expect(after.entries).toHaveLength(3);
        expect(answers.map(({ _tag }) => _tag).toSorted()).toStrictEqual(["Conflict", "Written"]);
        expect(answers).toContainEqual({ _tag: "Written", seqs: [winner] });
        expect(answers).toContainEqual({ _tag: "Conflict", last: winner });
      }).pipe(Effect.scoped),
  );
  it.effect(
    "writes more entries in one call than SQLite binds parameters in one statement, and checks all their keys",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const many = Arr.makeBy(100_001, (i) => ({ kind: "x", key: `K${i}`, data: i }));
        const { answers, newest } = yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* both;
            const answers = yield* Effect.all([
              Actions.call(write, { session: S1, entries: many }),
              Actions.call(write, {
                session: S1,
                entries: [{ kind: "x", key: "new", data: null }, ...many.toReversed()],
              }),
            ]);
            const newest = yield* Actions.call(read, { session: S1, order: "desc", limit: 1 });
            return { answers, newest };
          }),
        );
        const [writtenMany, resent] = answers;
        const seqs = writtenMany._tag === "Written" ? writtenMany.seqs : [];
        expect(seqs).toHaveLength(100_001);
        expect(seqs.every((seq, i) => i === 0 || seq === (seqs[i - 1] ?? 0) + 1)).toBe(true);
        expect(resent).toStrictEqual({ _tag: "Duplicate", key: "K100000", seq: seqs.at(-1) });
        expect(newest).toStrictEqual({
          entries: [
            {
              seq: seqs.at(-1),
              session: S1,
              at: expect.any(Number),
              kind: "x",
              key: "K100000",
              data: 100_000,
            },
          ],
          last: seqs.at(-1),
        });
      }).pipe(Effect.scoped),
    30_000,
  );
});
