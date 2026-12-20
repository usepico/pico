import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Actions } from "@usepico/kernel-api";
import { TranscriptApi } from "@usepico/transcript/api";
import { asChat, dataDir, S1, S2, written } from "../test/chat.ts";

const { create, delete: remove, tail } = TranscriptApi.actions;

const sentSeq = (session: typeof S1, n: number) =>
  Effect.map(written(session, [{ kind: "input", data: `${n}` }]), ([seq]) => seq);

const created = Effect.all([
  Actions.call(create, { id: S1, cwd: "/tmp/w" }),
  Actions.call(create, { id: S2, cwd: "/tmp/w" }),
]);

describe("tail", () => {
  it.effect(
    "first delivers the entry sent right after subscribe returns, never one sent before it, and then each entry in seq order across sessions with the kind, key and data written, any JSON value as data",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const { seqs, delivered } = yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* created;
            yield* sentSeq(S1, 1);
            const entries = yield* Actions.subscribe(tail, {});
            const seqs = [
              ...(yield* written(S1, [
                { kind: "input", key: "I1", data: { text: "打印机", parts: [[1], []] } },
                { kind: "run-start", data: null },
              ])),
              ...(yield* written(S2, [
                { kind: "x", key: "K", data: "text" },
                { kind: "y", data: -1.5 },
                { kind: "z", data: true },
              ])),
              yield* sentSeq(S1, 2),
            ];
            const delivered = yield* Stream.runCollect(Stream.take(entries, 6));
            return { seqs, delivered };
          }),
        );
        const at = expect.any(Number);
        expect(delivered).toStrictEqual([
          {
            seq: seqs[0],
            session: S1,
            at,
            kind: "input",
            key: "I1",
            data: { text: "打印机", parts: [[1], []] },
          },
          { seq: seqs[1], session: S1, at, kind: "run-start", key: null, data: null },
          { seq: seqs[2], session: S2, at, kind: "x", key: "K", data: "text" },
          { seq: seqs[3], session: S2, at, kind: "y", key: null, data: -1.5 },
          { seq: seqs[4], session: S2, at, kind: "z", key: null, data: true },
          { seq: seqs[5], session: S1, at, kind: "input", key: null, data: "2" },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "delivers all 150 entries sent after subscribing, in order, to a consumer that reads only after the last send",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const { sent, delivered } = yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* created;
            const entries = yield* Actions.subscribe(tail, {});
            const sent = yield* Effect.forEach(
              Array.from({ length: 150 }, (_, n) => n + 1),
              (n) => {
                const session = n % 2 === 0 ? S2 : S1;
                return Effect.map(sentSeq(session, n), (seq) => ({ seq, session }));
              },
            );
            const delivered = yield* Stream.runCollect(Stream.take(entries, 150));
            return { sent, delivered };
          }),
        );
        expect(delivered.map(({ seq, session }) => ({ seq, session }))).toStrictEqual(sent);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "skips the entries of a session deleted before tail read them, then delivers the next entry",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const { sent, marker, delivered } = yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* created;
            const entries = yield* Actions.subscribe(tail, {});
            const sent = yield* Effect.forEach(
              Array.from({ length: 150 }, (_, n) => n + 1),
              (n) => sentSeq(S1, n),
            );
            yield* Actions.call(remove, { session: S1 });
            const marker = yield* sentSeq(S2, 151);
            const delivered = yield* Stream.runCollect(
              Stream.takeUntil(entries, ({ seq }) => seq === marker),
            );
            return { sent, marker, delivered };
          }),
        );
        const early = delivered.slice(0, -1).map(({ seq }) => seq);
        expect(delivered.at(-1)?.seq).toBe(marker);
        expect(early).toStrictEqual(sent.slice(0, early.length));
        expect(early.length).toBeLessThan(sent.length);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps the CPU idle while no entry is sent", () =>
    Effect.gen(function* () {
      const dir = yield* dataDir;
      const busy = yield* asChat(
        dir,
        Effect.gen(function* () {
          const entries = yield* Actions.subscribe(tail, {});
          yield* Effect.forkChild(Stream.runDrain(entries));
          yield* Effect.replicateEffect(Effect.yieldNow, 10, { discard: true });
          const start = process.cpuUsage();
          yield* Effect.replicateEffect(Effect.yieldNow, 200, { discard: true });
          const { user, system } = process.cpuUsage(start);
          return user + system;
        }),
      );
      expect(busy).toBeLessThan(50_000);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps no memory for tails that have closed", () =>
    Effect.gen(function* () {
      const dir = yield* dataDir;
      const retained = yield* asChat(
        dir,
        Effect.gen(function* () {
          const openAndClose = Effect.scoped(Effect.asVoid(Actions.subscribe(tail, {})));
          yield* Effect.replicateEffect(openAndClose, 500, { discard: true });
          Bun.gc(true);
          const before = process.memoryUsage().heapUsed;
          yield* Effect.replicateEffect(openAndClose, 5000, { discard: true });
          Bun.gc(true);
          return process.memoryUsage().heapUsed - before;
        }),
      );
      expect(retained).toBeLessThan(1_000_000);
    }).pipe(Effect.scoped),
  );
});
