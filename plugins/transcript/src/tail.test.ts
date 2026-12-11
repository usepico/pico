import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Actions } from "@pico/kernel-api";
import { TranscriptApi } from "@pico/plugin-transcript/api";
import { asChat, dataDir, inputId, S1, S2 } from "../test/chat.ts";

const { create, delete: remove, send, tail } = TranscriptApi.actions;

const sentSeq = (session: typeof S1, n: number) =>
  Effect.flatMap(Actions.call(send, { session, id: inputId(n), text: `${n}` }), (sent) =>
    sent._tag === "Sent" ? Effect.succeed(sent.seq) : Effect.die(sent),
  );

const created = Effect.all([
  Actions.call(create, { id: S1, cwd: "/tmp/w" }),
  Actions.call(create, { id: S2, cwd: "/tmp/w" }),
]);

describe("tail", () => {
  it.effect(
    "first delivers the entry sent right after subscribe returns, never one sent before it",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const { sent, first } = yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* created;
            yield* sentSeq(S1, 1);
            const entries = yield* Actions.subscribe(tail, {});
            const sent = yield* sentSeq(S1, 2);
            const first = yield* Stream.runCollect(Stream.take(entries, 1));
            return { sent, first };
          }),
        );
        expect(first).toStrictEqual([
          {
            seq: sent,
            session: S1,
            at: expect.any(Number),
            kind: "input",
            data: { id: inputId(2), from: "test/chat", text: "2" },
          },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("delivers entries of every session in seq order", () =>
    Effect.gen(function* () {
      const dir = yield* dataDir;
      const { sent, delivered } = yield* asChat(
        dir,
        Effect.gen(function* () {
          yield* created;
          const entries = yield* Actions.subscribe(tail, {});
          const sent = yield* Effect.all([sentSeq(S1, 1), sentSeq(S2, 2), sentSeq(S1, 3)]);
          const delivered = yield* Stream.runCollect(Stream.take(entries, 3));
          return { sent, delivered };
        }),
      );
      expect(delivered.map(({ seq, session }) => [seq, session])).toStrictEqual([
        [sent[0], S1],
        [sent[1], S2],
        [sent[2], S1],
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
              (n) => sentSeq(n % 2 === 0 ? S2 : S1, n),
            );
            const delivered = yield* Stream.runCollect(Stream.take(entries, 150));
            return { sent, delivered };
          }),
        );
        expect(delivered.map(({ seq }) => seq)).toStrictEqual(sent);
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
});
