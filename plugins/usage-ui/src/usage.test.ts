import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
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
  usageOf,
  used,
} from "../test/usage.ts";

describe("pico/usage-ui/usage", () => {
  it.effect(
    "answers a final text's own usage and the exact sum of a question's three replies, and the first reply's own usage twice",
    () =>
      inSession((written) =>
        Effect.gen(function* () {
          const seqs = yield* written(S1, [
            message("fix login"),
            replyOf(used(1, 1, 0.01)),
            { kind: "tool-result", data: { call: "c1", failed: false, text: "ok" } },
            replyOf(used(2, 2, 0.02)),
            { kind: "tool-result", data: { call: "c2", failed: false, text: "ok" } },
            replyOf(used(4, 4, 0.04)),
          ]);
          expect(yield* usageOf(S1, seqAt(seqs, 5))).toStrictEqual({
            _tag: "Found",
            model: fable,
            usage: used(4, 4, 0.04),
            since: { input: 7, output: 7, cacheRead: 70, cacheWrite: 14, cost: 0.07 },
          });
          expect(yield* usageOf(S1, seqAt(seqs, 1))).toMatchObject({
            usage: used(1, 1, 0.01),
            since: used(1, 1, 0.01),
          });
          expect(yield* usageOf(S1, seqAt(seqs, 3))).toMatchObject({
            since: { input: 3, cost: expect.closeTo(0.03, 10) },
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
          const sinceOf = (at: number) => usageOf(S1, seqAt(seqs, at));
          expect(yield* sinceOf(3)).toMatchObject({ since: { input: 3 } });
          expect(yield* sinceOf(6)).toMatchObject({ since: { input: 30 } });
        }),
      ),
  );

  it.effect(
    "leaves compaction summaries, failed replies and other sessions out of the sum, and counts from the session's start when no message came before",
    () =>
      inSession((written) =>
        Effect.gen(function* () {
          yield* written(S2, [message("elsewhere"), replyOf(used(500, 500, 5))]);
          const seqs = yield* written(S1, [
            replyOf(used(1, 1, 0.01)),
            compaction,
            failedReply,
            replyOf(used(2, 2, 0.02)),
          ]);
          expect(yield* usageOf(S1, seqAt(seqs, 3))).toMatchObject({ since: { input: 3 } });
        }),
      ),
  );

  it.effect(
    "leaves the cost out of a reply that has none, and out of a sum with one such reply, while the other replies keep theirs",
    () =>
      inSession((written) =>
        Effect.gen(function* () {
          const seqs = yield* written(S1, [
            message("one"),
            replyOf(used(1, 1)),
            replyOf(used(2, 2, 0.02)),
          ]);
          const old = yield* usageOf(S1, seqAt(seqs, 1));
          const latest = yield* usageOf(S1, seqAt(seqs, 2));
          expect(old).toMatchObject({ _tag: "Found", usage: { input: 1 } });
          expect(old._tag === "Found" && "cost" in old.usage).toBe(false);
          expect(old._tag === "Found" && "cost" in old.since).toBe(false);
          expect(latest._tag === "Found" && latest.usage.cost).toBe(0.02);
          expect(latest._tag === "Found" && "cost" in latest.since).toBe(false);
          expect(latest).toMatchObject({ since: { input: 3 } });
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
        expect(yield* usageOf(S1, seqAt(seqs, 1))).toMatchObject({ model: fable });
        expect(yield* usageOf(S1, seqAt(seqs, 3))).toMatchObject({ model: harbor });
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
            { kind: "tool-result", data: { call: "c0", failed: false, text: "ok" } },
            failedReply,
            { kind: "tool-result", data: { call: "c1", failed: false, text: "ok" } },
          ]);
          const last = seqAt(seqs, 372);
          const answer = yield* usageOf(S1, last);
          expect(answer).toMatchObject({ since: { input: 250, output: 250 } });
          expect(yield* usageOf(S1, seqAt(seqs, 0))).toStrictEqual({ _tag: "NotFound" });
          expect(yield* usageOf(S1, seqAt(seqs, 373))).toStrictEqual({ _tag: "NotFound" });
          expect(yield* usageOf(S1, seqAt(seqs, 374))).toStrictEqual({ _tag: "NotFound" });
          expect(yield* usageOf(S1, seqAt(seqs, 375))).toStrictEqual({ _tag: "NotFound" });
          expect(yield* usageOf(S2, last)).toStrictEqual({ _tag: "NotFound" });
        }),
      ),
  );
});
