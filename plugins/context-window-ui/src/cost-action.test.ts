import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { RewindApi } from "@usepico/rewind/api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  completed,
  costOf,
  failedCompletion,
  failedReply,
  inKernel,
  input,
  reply,
  S1,
  S2,
} from "../test/cost.ts";

describe("pico/context-window-ui/cost", () => {
  it.effect(
    "sums the stored cost of the session's replies and completions of every purpose, and leaves out failed requests and other sessions",
    () =>
      inKernel((write) =>
        Effect.gen(function* () {
          yield* write(S2, [input, reply(5), completed("compaction", 7)]);
          yield* write(S1, [
            input,
            reply(0.5),
            reply(1),
            failedReply,
            reply(0.34),
            completed("title", 0.01),
            failedCompletion,
            completed("aside", 0.02),
            completed("compaction", 0.1),
          ]);
          expect(yield* costOf(S1)).toBeCloseTo(1.97, 10);
        }),
      ),
  );

  it.effect(
    "answers null, not 0, when one reply or one completion has no stored cost, and when the session has no request or does not exist",
    () =>
      inKernel((write) =>
        Effect.gen(function* () {
          yield* write(S1, [input, reply(0.5), reply()]);
          yield* write(S2, [input, reply(0.5), completed("title")]);
          expect(yield* costOf(S1)).toBeNull();
          expect(yield* costOf(S2)).toBeNull();
          const empty = S1.replace(/R$/, "Q") as typeof S1;
          yield* write(empty, [input, failedReply, failedCompletion]);
          expect(yield* costOf(empty)).toBeNull();
          expect(yield* costOf(S1.replace(/R$/, "P") as typeof S1)).toBeNull();
        }),
      ),
  );

  it.effect("adds a cost of 0 and sums a session that spans several pages of entries", () =>
    inKernel((write) =>
      Effect.gen(function* () {
        yield* write(S1, [input, reply(0), ...Array.from({ length: 250 }, () => reply(0.01))]);
        expect(yield* costOf(S1)).toBeCloseTo(2.5, 10);
      }),
    ),
  );

  it.effect("reads the session again on each call, so a request that ended since is in", () =>
    inKernel((write) =>
      Effect.gen(function* () {
        yield* write(S1, [input, reply(1.84)]);
        expect(yield* costOf(S1)).toBeCloseTo(1.84, 10);
        yield* write(S1, [reply(0.16)]);
        expect(yield* costOf(S1)).toBeCloseTo(2, 10);
      }),
    ),
  );

  it.effect("still counts a reply that a rewind left out of the conversation", () =>
    inKernel((write) =>
      Effect.gen(function* () {
        yield* write(S1, [
          input,
          reply(0.5),
          { ...input, key: "in-2" },
          reply(1),
          completed("compaction", 0.34),
        ]);
        const { entries } = yield* Actions.call(TranscriptApi.actions.read, {
          session: S1,
          where: { _tag: "In", field: "kind", values: ["input"] },
        });
        const last = entries.at(-1);
        if (last === undefined) return yield* Effect.die("no input");
        const rewound = yield* Actions.call(RewindApi.actions.to, {
          session: S1,
          input: last.seq,
        });
        expect(rewound._tag).toBe("Rewound");
        expect(yield* costOf(S1)).toBeCloseTo(1.84, 10);
      }),
    ),
  );
});
