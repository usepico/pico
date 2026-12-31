import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import {
  compaction,
  failedReply,
  fable,
  harbor,
  inSession,
  message,
  notice,
  replyOf,
  S1,
  S2,
  seqAt,
  storedAt,
  tookMs,
  usageOf,
  used,
} from "../test/usage.ts";

const stored = TestClock.setTime(storedAt);

describe("pico/usage-ui/usage", () => {
  it.effect(
    "answers the exact sum of a question's three replies with the number of requests and the model time, and the first reply alone twice",
    () =>
      inSession((written) =>
        Effect.gen(function* () {
          yield* stored;
          const seqs = yield* written(S1, [
            message("fix login"),
            tookMs(used(1, 1, 0.01), 10_000),
            {
              kind: "tool-result",
              data: { call: "c1", failed: false, text: "ok" },
            },
            tookMs(used(2, 2, 0.02), 15_000),
            {
              kind: "tool-result",
              data: { call: "c2", failed: false, text: "ok" },
            },
            tookMs(used(4, 4, 0.04), 24_000),
          ]);
          expect(yield* usageOf(S1, seqAt(seqs, 5))).toStrictEqual({
            _tag: "Found",
            model: fable,
            usage: {
              input: 7,
              output: 7,
              cacheRead: 70,
              cacheWrite: 14,
              cost: 0.07,
            },
            requests: 3,
            modelMs: 49_000,
          });
          expect(yield* usageOf(S1, seqAt(seqs, 1))).toStrictEqual({
            _tag: "Found",
            model: fable,
            usage: used(1, 1, 0.01),
            requests: 1,
            modelMs: 10_000,
          });
          expect(yield* usageOf(S1, seqAt(seqs, 3))).toMatchObject({
            usage: { input: 3, cost: expect.closeTo(0.03, 10) },
            requests: 2,
            modelMs: 25_000,
          });
        }),
      ),
  );

  it.effect(
    "keeps counting across a notice and starts again at a second message from the person",
    () =>
      inSession((written) =>
        Effect.gen(function* () {
          const seqs = yield* written(S1, [
            message("one"),
            replyOf(used(1, 1, 0.01)),
            notice("build finished"),
            replyOf(used(2, 2, 0.02)),
            message("two"),
            replyOf(used(10, 10, 0.1)),
            replyOf(used(20, 20, 0.2)),
          ]);
          const sumAt = (at: number) => usageOf(S1, seqAt(seqs, at));
          expect(yield* sumAt(3)).toMatchObject({
            usage: { input: 3 },
            requests: 2,
          });
          expect(yield* sumAt(6)).toMatchObject({
            usage: { input: 30 },
            requests: 2,
          });
        }),
      ),
  );

  it.effect(
    "leaves compaction summaries, failed replies and other sessions out of the sum, and counts from the session's start when no message came before",
    () =>
      inSession((written) =>
        Effect.gen(function* () {
          yield* stored;
          yield* written(S2, [message("elsewhere"), replyOf(used(500, 500, 5))]);
          const seqs = yield* written(S1, [
            tookMs(used(1, 1, 0.01), 1_000),
            compaction,
            failedReply(storedAt - 7_000),
            tookMs(used(2, 2, 0.02), 2_000),
          ]);
          expect(yield* usageOf(S1, seqAt(seqs, 3))).toMatchObject({
            usage: { input: 3 },
            requests: 2,
            modelMs: 3_000,
          });
        }),
      ),
  );

  it.effect(
    "leaves the cost out of a sum with one reply that has none, while the other numbers keep every reply",
    () =>
      inSession((written) =>
        Effect.gen(function* () {
          const seqs = yield* written(S1, [
            message("one"),
            replyOf(used(1, 1, 0.01)),
            replyOf(used(1, 1)),
            replyOf(used(2, 2, 0.02)),
          ]);
          const gap = yield* usageOf(S1, seqAt(seqs, 3));
          expect(gap).toMatchObject({ usage: { input: 4 }, requests: 3 });
          expect(gap._tag === "Found" && "cost" in gap.usage).toBe(false);
          const before = yield* usageOf(S1, seqAt(seqs, 1));
          expect(before._tag === "Found" && before.usage.cost).toBe(0.01);
        }),
      ),
  );

  it.effect("leaves the model time out of a sum with one reply that has no start time", () =>
    inSession((written) =>
      Effect.gen(function* () {
        yield* stored;
        const seqs = yield* written(S1, [
          message("one"),
          tookMs(used(1, 1, 0.01), 10_000),
          replyOf(used(1, 1, 0.01)),
          tookMs(used(2, 2, 0.02), 24_000),
        ]);
        const gap = yield* usageOf(S1, seqAt(seqs, 3));
        expect(gap).toMatchObject({ requests: 3 });
        expect(gap._tag === "Found" && "modelMs" in gap).toBe(false);
        expect(yield* usageOf(S1, seqAt(seqs, 1))).toMatchObject({
          modelMs: 10_000,
        });
      }),
    ),
  );

  it.effect("names the model of the reply asked about after a switch in the middle of a run", () =>
    inSession((written) =>
      Effect.gen(function* () {
        const seqs = yield* written(S1, [
          message("one"),
          replyOf(used(1, 1, 0.01), fable),
          { kind: "model", data: { model: harbor } },
          replyOf(used(2, 2, 0.02), harbor),
        ]);
        expect(yield* usageOf(S1, seqAt(seqs, 1))).toMatchObject({
          model: fable,
        });
        expect(yield* usageOf(S1, seqAt(seqs, 3))).toMatchObject({
          model: harbor,
        });
      }),
    ),
  );

  it.effect(
    "sums a run of more than one page of replies, and answers NotFound for a seq that is not a stored reply and for a session that does not exist",
    () =>
      inSession((written) =>
        Effect.gen(function* () {
          const seqs = yield* written(S1, [
            message("earlier"),
            replyOf(used(100, 100, 1)),
            message("long"),
            ...Array.from({ length: 120 }, (_, at) => notice(`build ${at}`)),
            ...Array.from({ length: 250 }, () => replyOf(used(1, 1, 0.01))),
            {
              kind: "tool-result",
              data: { call: "c0", failed: false, text: "ok" },
            },
            failedReply(),
            {
              kind: "tool-result",
              data: { call: "c1", failed: false, text: "ok" },
            },
          ]);
          const last = seqAt(seqs, 372);
          const answer = yield* usageOf(S1, last);
          expect(answer).toMatchObject({
            usage: { input: 250, output: 250 },
            requests: 250,
          });
          expect(yield* usageOf(S1, seqAt(seqs, 0))).toStrictEqual({
            _tag: "NotFound",
          });
          expect(yield* usageOf(S1, seqAt(seqs, 373))).toStrictEqual({
            _tag: "NotFound",
          });
          expect(yield* usageOf(S1, seqAt(seqs, 374))).toStrictEqual({
            _tag: "NotFound",
          });
          expect(yield* usageOf(S1, seqAt(seqs, 375))).toStrictEqual({
            _tag: "NotFound",
          });
          expect(yield* usageOf(S2, last)).toStrictEqual({ _tag: "NotFound" });
        }),
      ),
  );
});
