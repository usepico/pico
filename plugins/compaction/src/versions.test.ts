import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { Actions } from "@usepico/kernel-api";
import { InputId } from "@usepico/loop/api";
import { RewindApi } from "@usepico/rewind/api";
import { rewindBefore } from "@usepico/rewind/testing";
import { Seq, TranscriptApi } from "@usepico/transcript/api";
import {
  compact,
  compactions,
  create,
  filled,
  isSummaryRequest,
  type Kit,
  readAll,
  S1,
  settle,
  shown,
  text,
  untilCompactions,
  untilRunEnds,
  withKernel,
} from "../test/compaction.ts";

const goBackTo = (after: Seq, nth: number) =>
  Actions.call(RewindApi.actions.to, {
    session: S1,
    id: InputId.make(`01KDVDNAZ9GMVY4WD7SY5WWXR${nth}`),
    after,
  });

const newest = Effect.map(readAll(), (entries) => entries.at(-1)?.seq ?? Seq.make(0));

const summarize = (kit: Kit, summary: string) =>
  Effect.gen(function* () {
    const compacting = yield* Effect.forkChild(compact());
    yield* kit.answer(text(summary));
    return yield* Fiber.join(compacting);
  });

// "first" and "second" answered, each in its own run.
const twoRuns = (kit: Kit) =>
  Effect.gen(function* () {
    yield* create();
    yield* kit.send(1, "first");
    yield* kit.answer(text("one"));
    yield* untilRunEnds(1);
    yield* kit.send(2, "second");
    yield* kit.answer(text("two"));
    yield* untilRunEnds(2);
    return {};
  });

describe("pico/compaction across versions of a conversation", () => {
  it.effect(
    "leaves a compaction of version 2 out of version 1 after a return, and applies version 1's own earlier compaction again",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* twoRuns(kit);
          expect(yield* summarize(kit, "SUMMARY-1")).toMatchObject({ _tag: "Compacted" });
          const third = yield* kit.send(3, "third");
          yield* kit.answer(text("three"));
          yield* untilRunEnds(3);
          const endOne = yield* newest;
          yield* rewindBefore(S1, third);
          yield* kit.send(4, "fourth");
          yield* kit.answer(text("four"));
          yield* untilRunEnds(4);
          expect(yield* summarize(kit, "SUMMARY-2")).toMatchObject({ _tag: "Compacted" });
          yield* goBackTo(endOne, 1);
          yield* kit.send(5, "fifth");
          const request = yield* kit.answer(text("five"));
          const said = shown(request.messages).join("\n");
          expect(said).toContain("SUMMARY-1");
          expect(said).not.toContain("SUMMARY-2");
          expect(shown(request.messages).slice(1)).toStrictEqual([
            "user: third",
            "assistant: three",
            expect.stringContaining("fifth"),
          ]);
          expect(compactions(yield* readAll())).toHaveLength(2);
        }),
      ),
  );

  it.effect(
    "does not answer Empty to compact in version 1 because of a summary in version 2 that covers more than version 1 holds",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* twoRuns(kit);
          const third = yield* kit.send(3, "third");
          yield* kit.answer(text("three"));
          yield* untilRunEnds(3);
          const endOne = yield* newest;
          yield* rewindBefore(S1, third);
          yield* Actions.call(TranscriptApi.actions.write, {
            session: S1,
            entries: [
              { kind: "compaction", data: { upTo: Seq.make(10_000), summary: "SUMMARY-2" } },
            ],
          });
          yield* goBackTo(endOne, 1);
          expect(yield* summarize(kit, "SUMMARY-1")).toMatchObject({ _tag: "Compacted" });
        }),
      ),
  );

  it.effect(
    "drops a summary whose render a return to another version left, and keeps one when the conversation went away and came back while it was made",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* twoRuns(kit);
          const third = yield* kit.send(3, "third");
          yield* kit.answer(text("three"));
          yield* untilRunEnds(3);
          const endOne = yield* newest;
          const away = yield* Effect.forkChild(compact());
          const held = yield* kit.next;
          yield* rewindBefore(S1, third);
          yield* kit.reply(held, text("SUMMARY-1"));
          expect(yield* Fiber.join(away)).toStrictEqual({ _tag: "Dropped", reason: "Rewound" });
          yield* goBackTo(endOne, 1);
          const atReturn = yield* newest;
          const back = yield* Effect.forkChild(compact());
          const heldAgain = yield* kit.next;
          yield* rewindBefore(S1, third);
          yield* Actions.call(TranscriptApi.actions.write, {
            session: S1,
            entries: [{ kind: "compaction", data: { upTo: endOne, summary: "SUMMARY-ELSEWHERE" } }],
          });
          yield* goBackTo(atReturn, 2);
          yield* kit.reply(heldAgain, text("SUMMARY-2"));
          expect(yield* Fiber.join(back)).toMatchObject({ _tag: "Compacted" });
          expect(compactions(yield* readAll())).toHaveLength(2);
        }),
      ),
  );

  it.effect(
    "drops a summary that was begun at a rewind when the conversation then goes on from the end of the version the rewind left, so the next request still holds that version",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* create();
          yield* kit.send(1, "first");
          yield* kit.answer(text("one"));
          yield* untilRunEnds(1);
          const second = yield* kit.send(2, "second");
          yield* kit.answer(text("two"));
          yield* untilRunEnds(2);
          const endOne = yield* newest;
          yield* rewindBefore(S1, second);
          const compacting = yield* Effect.forkChild(compact());
          const held = yield* kit.next;
          yield* goBackTo(endOne, 1);
          yield* kit.reply(held, text("SUMMARY-OF-FIRST"));
          expect(yield* Fiber.join(compacting)).toStrictEqual({
            _tag: "Dropped",
            reason: "Rewound",
          });
          expect(compactions(yield* readAll())).toHaveLength(0);
          yield* kit.send(3, "third");
          const request = yield* kit.answer(text("three"));
          const said = shown(request.messages);
          expect(said.slice(0, 4)).toStrictEqual([
            "user: first",
            "assistant: one",
            "user: second",
            "assistant: two",
          ]);
          expect(said).toHaveLength(5);
          expect(said[4]).toMatch(/third$/);
        }),
      ),
  );

  it.effect(
    "still starts an automatic summary in version 1 after a return when only version 2 has a newer compaction",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* create();
          yield* kit.send(1, "first");
          yield* kit.answer(text("one"));
          yield* untilRunEnds(1);
          const second = yield* kit.send(2, "second");
          yield* kit.answer(text("two", filled(0.8)));
          yield* untilRunEnds(2);
          const endOne = yield* newest;
          yield* rewindBefore(S1, second);
          yield* kit.send(3, "second again");
          yield* kit.answer(text("again"));
          yield* untilRunEnds(3);
          expect(yield* summarize(kit, "SUMMARY-2")).toMatchObject({ _tag: "Compacted" });
          yield* goBackTo(endOne, 1);
          yield* kit.send(4, "third");
          const first = yield* kit.next;
          const other = yield* kit.next;
          const summary = isSummaryRequest(first.input) ? first : other;
          const run = summary === first ? other : first;
          expect(isSummaryRequest(summary.input)).toBe(true);
          yield* kit.reply(summary, text("SUMMARY-3"));
          yield* untilCompactions(2);
          yield* kit.reply(run, text("three"));
          yield* untilRunEnds(4);
          yield* settle;
        }),
      ),
  );

  it.effect(
    "writes no compaction for an automatic summary when the conversation goes back before the input that started it while it is made",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* create();
          yield* kit.send(1, "first");
          yield* kit.answer(text("one", filled(0.8)));
          yield* untilRunEnds(1);
          const second = yield* kit.send(2, "second");
          const first = yield* kit.next;
          const other = yield* kit.next;
          const summary = isSummaryRequest(first.input) ? first : other;
          const run = summary === first ? other : first;
          expect(isSummaryRequest(summary.input)).toBe(true);
          yield* kit.reply(run, text("two"));
          yield* untilRunEnds(2);
          yield* rewindBefore(S1, second);
          yield* kit.reply(summary, text("SUMMARY-OF-TWO"));
          yield* settle;
          expect(compactions(yield* readAll())).toHaveLength(0);
        }),
      ),
  );

  it.effect(
    "starts an automatic summary for a full reply that came after the newest compaction of the conversation",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* twoRuns(kit);
          expect(yield* summarize(kit, "SUMMARY-1")).toMatchObject({ _tag: "Compacted" });
          yield* kit.send(3, "third");
          yield* kit.answer(text("three", filled(0.8)));
          yield* untilRunEnds(3);
          yield* kit.send(4, "fourth");
          const first = yield* kit.next;
          const other = yield* kit.next;
          const summary = isSummaryRequest(first.input) ? first : other;
          const run = summary === first ? other : first;
          expect(isSummaryRequest(summary.input)).toBe(true);
          yield* kit.reply(summary, text("SUMMARY-2"));
          yield* untilCompactions(2);
          yield* kit.reply(run, text("four"));
          yield* untilRunEnds(4);
        }),
      ),
  );
});
