import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scheduler from "effect/Scheduler";
import { Actions, type ActionFailed } from "@usepico/kernel-api";
import { TranscriptApi } from "@usepico/transcript/api";
import { asChat, dataDir, S1, S2, S9, written } from "../test/chat.ts";

const { create, read, write } = TranscriptApi.actions;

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
  it.effect(
    "writes the entries of one call in their order with rising seqs, and read returns each with its kind, key and data, and last at the newest, any JSON value as data; answers Duplicate, writing nothing, with the first entry in the order given whose key the session holds and that entry's seq, whatever expect says; Written for a key that only another session holds; and NoSession for a session that does not exist, which reads as no entries and last null",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const entries = [
          ...opening,
          {
            kind: "value",
            data: { text: "打印机", parts: [[1, 2], [{ ok: false }], []], none: null },
          },
          { kind: "value", data: "plain text" },
          { kind: "value", data: "lone \ud800 surrogate" },
          { kind: "value", data: -12.5 },
          { kind: "value", data: null },
          { kind: "value", key: "R1", data: true },
        ] as const;
        const answers = yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* both;
            const first = yield* Actions.call(write, {
              session: S1,
              entries,
              expect: { last: null },
            });
            const last = first._tag === "Written" ? (first.seqs.at(-1) ?? null) : null;
            const resent = yield* Effect.forEach(
              [
                { entries: opening, expect: { last: null } },
                { entries: opening, expect: { last } },
                { entries: opening },
                {
                  entries: [
                    { kind: "x", key: "K", data: 1 },
                    { kind: "y", key: "I1", data: 2 },
                  ],
                },
                {
                  entries: [
                    { kind: "x", key: "K", data: 1 },
                    { kind: "y", key: "R1", data: 2 },
                    { kind: "z", key: "I1", data: 3 },
                  ],
                },
              ] as const,
              (rest) => Actions.call(write, { session: S1, ...rest }),
            );
            return {
              first,
              resent,
              other: yield* Actions.call(write, {
                session: S2,
                entries: [{ kind: "input", key: "I1", data: 2 }],
              }),
              missing: yield* Effect.all([
                Actions.call(write, { session: S9, entries: opening }),
                Actions.call(write, { session: S9, entries: opening, expect: { last: null } }),
                Actions.call(read, { session: S9 }),
              ]),
              s1: yield* Actions.call(read, { session: S1 }),
              s2: yield* Actions.call(read, { session: S2 }),
            };
          }),
        );
        const seqs = answers.first._tag === "Written" ? answers.first.seqs : [];
        expect(answers.first).toStrictEqual({
          _tag: "Written",
          seqs: entries.map(() => expect.any(Number)),
        });
        expect(answers.s1).toStrictEqual({
          entries: entries.map((entry, i) => ({
            seq: seqs[i],
            session: S1,
            at: expect.any(Number),
            kind: entry.kind,
            key: "key" in entry ? entry.key : null,
            data: entry.data,
          })),
          last: seqs.at(-1),
        });
        const duplicate = { _tag: "Duplicate", key: "I1", seq: seqs[0] };
        expect(answers.resent).toStrictEqual([
          duplicate,
          duplicate,
          duplicate,
          duplicate,
          { _tag: "Duplicate", key: "R1", seq: seqs.at(-1) },
        ]);
        const other = answers.other._tag === "Written" ? answers.other.seqs[0] : undefined;
        expect(answers.other).toStrictEqual({ _tag: "Written", seqs: [other] });
        expect(answers.s2.entries.map(({ seq, key }) => [seq, key])).toStrictEqual([[other, "I1"]]);
        expect(answers.missing).toStrictEqual([
          { _tag: "NoSession" },
          { _tag: "NoSession" },
          { entries: [], last: null },
        ]);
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
