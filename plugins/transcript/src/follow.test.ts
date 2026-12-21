import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { Actions } from "@usepico/kernel-api";
import { Seq, TranscriptApi } from "@usepico/transcript/api";
import { asChat, dataDir, S1, S2, S9, written } from "../test/chat.ts";

const { create, follow } = TranscriptApi.actions;
const remove = TranscriptApi.actions.delete;

const sent = (session: typeof S1, n: number) =>
  Effect.map(written(session, [{ kind: "input", data: n }]), ([seq]) => seq ?? Seq.make(-1));

const created = Effect.all([
  Actions.call(create, { id: S1, cwd: "/tmp/w" }),
  Actions.call(create, { id: S2, cwd: "/tmp/w" }),
]);

describe("follow", () => {
  it.effect(
    "delivers every entry of the session in seq order, then each entry written later, none of another session's; with after it starts at the first entry above after",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const seen = yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* created;
            const before = [yield* sent(S1, 1), yield* sent(S1, 2)];
            yield* sent(S2, 0);
            before.push(yield* sent(S1, 3));
            const all = yield* Actions.subscribe(follow, { session: S1 });
            const fromSecond = yield* Actions.subscribe(follow, {
              session: S1,
              after: before[1] ?? Seq.make(-1),
            });
            yield* sent(S2, 0);
            const later = [yield* sent(S1, 4), yield* sent(S1, 5)];
            return {
              seqs: [...before, ...later],
              all: yield* Stream.runCollect(Stream.take(all, 5)),
              fromSecond: yield* Stream.runCollect(Stream.take(fromSecond, 3)),
            };
          }),
        );
        const at = expect.any(Number);
        expect(seen.all).toStrictEqual(
          seen.seqs.map((seq, n) => ({
            seq,
            session: S1,
            at,
            kind: "input",
            key: null,
            data: n + 1,
          })),
        );
        expect(seen.fromSecond.map(({ data }) => data)).toStrictEqual([3, 4, 5]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "delivers each seq of the session exactly once, in order, when it starts while 200 entries are being written, 20 times over",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const rounds = yield* asChat(
          dir,
          Effect.forEach(
            Array.from({ length: 20 }, (_, round) => round),
            (round) =>
              Effect.gen(function* () {
                const session = round % 2 === 0 ? S1 : S2;
                yield* Actions.call(remove, { session });
                yield* Actions.call(create, { id: session, cwd: "/tmp/w" });
                const midway = yield* Deferred.make<void>();
                const writing = yield* Effect.forkChild(
                  Effect.forEach(
                    Array.from({ length: 200 }, (_, n) => n),
                    (n) =>
                      Effect.andThen(
                        n === 20 + round * 8 ? Deferred.succeed(midway, undefined) : Effect.void,
                        sent(session, n),
                      ),
                  ),
                );
                yield* Deferred.await(midway);
                const entries = yield* Actions.subscribe(follow, { session });
                const queued = yield* Queue.unbounded<Seq>();
                yield* Effect.forkScoped(
                  Stream.runForEach(entries, ({ seq }) => Queue.offer(queued, seq)),
                );
                const seqs = yield* Fiber.join(writing);
                const delivered = [yield* Queue.take(queued)];
                while (delivered.at(-1) !== seqs.at(-1)) delivered.push(yield* Queue.take(queued));
                yield* Effect.repeat(Effect.yieldNow, { times: 100 });
                delivered.push(...(yield* Queue.clear(queued)));
                return { seqs, delivered };
              }).pipe(Effect.scoped),
          ),
        );
        for (const { seqs, delivered } of rounds) expect(delivered).toStrictEqual(seqs);
      }).pipe(Effect.scoped),
    // The 4000 writes take about 3 s alone and ran past vitest's 5 s default in the full suite.
    30_000,
  );

  it.effect(
    "fails naming the session when no session has its id, and ends once the session is deleted",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const seen = yield* asChat(
          dir,
          Effect.gen(function* () {
            const missing = yield* Effect.match(Actions.subscribe(follow, { session: S9 }), {
              onFailure: ({ message }) => message,
              onSuccess: () => "subscribed",
            });
            yield* created;
            yield* sent(S1, 1);
            const entries = yield* Actions.subscribe(follow, { session: S1 });
            const delivered = yield* Queue.unbounded<unknown>();
            const following = yield* Effect.forkChild(
              Stream.runForEach(entries, ({ data }) => Queue.offer(delivered, data)),
            );
            yield* sent(S1, 2);
            const before = [yield* Queue.take(delivered), yield* Queue.take(delivered)];
            yield* Actions.call(remove, { session: S1 });
            yield* Fiber.join(following);
            return { missing, before, after: yield* Queue.clear(delivered) };
          }),
        );
        expect(seen).toStrictEqual({
          missing: `no session has the id ${S9}`,
          before: [1, 2],
          after: [],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ends without an entry of a session created later with the same id, when the delete and the create both land before it reads again",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const seen = yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* created;
            for (const n of [1, 2, 3]) yield* sent(S1, n);
            const entries = yield* Actions.subscribe(follow, { session: S1 });
            // A subscription queues one item, so follow reads no page past entry 3 until entry 2 is taken.
            const replaced = Effect.all([
              Actions.call(remove, { session: S1 }),
              Actions.call(create, { id: S1, cwd: "/tmp/w" }),
              written(S1, [{ kind: "input", data: "replacement" }]),
            ]);
            return yield* Stream.runCollect(
              entries.pipe(
                Stream.tap(({ data }) => (data === 1 ? replaced : Effect.void)),
                Stream.takeUntil(({ data }) => data === "replacement"),
                Stream.map(({ data }) => data),
              ),
            );
          }),
        );
        expect(seen[0]).toBe(1);
        expect(seen).toStrictEqual([1, 2, 3].slice(0, seen.length));
        expect(seen).not.toContain("replacement");
      }).pipe(Effect.scoped),
  );
});
