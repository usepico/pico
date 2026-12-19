import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { ActionFailed, Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { RewindApi } from "@usepico/rewind/api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  calling,
  compact,
  compactions,
  create,
  failure,
  filled,
  type HeldRequest,
  isSummaryRequest,
  type Kit,
  readAll,
  render,
  replyWith,
  S1,
  settle,
  shown,
  text,
  untilCompactions,
  untilRunEnds,
  withKernel,
} from "../test/compaction.ts";

const summaries = (kit: Kit) => kit.seen.filter(isSummaryRequest);

// The next two model requests, the run's and the summary's, in either order.
const runAndSummary = (kit: Kit) =>
  Effect.gen(function* () {
    const first = yield* kit.next;
    const second = yield* kit.next;
    return isSummaryRequest(first.input)
      ? { run: second, summary: first }
      : { run: first, summary: second };
  });

const nextRunRequest = (kit: Kit) =>
  Effect.flatMap(kit.next, (request) =>
    isSummaryRequest(request.input)
      ? Effect.die("a summary request came where the run's request was due")
      : Effect.succeed(request),
  );

// Answers each summary request that comes first with SUMMARY-n, n counting the summary requests
// so far, and returns the first run request.
const untilRunRequest = (kit: Kit): Effect.Effect<HeldRequest> =>
  Effect.flatMap(kit.next, (request) =>
    isSummaryRequest(request.input)
      ? Effect.andThen(
          kit.reply(request, text(`SUMMARY-${summaries(kit).length}`)),
          untilRunRequest(kit),
        )
      : Effect.succeed(request),
  );

// pico/compaction's first pico/models/check, which waits until released; later ones go through.
const firstCheckHeld = () => {
  const asked = Deferred.makeUnsafe<void>();
  const released = Deferred.makeUnsafe<void>();
  let checks = 0;
  const beforeCheck = Effect.suspend(() => {
    checks += 1;
    return checks === 1
      ? Effect.andThen(Deferred.succeed(asked, undefined), Deferred.await(released))
      : Effect.void;
  });
  return {
    beforeCheck,
    asked: Deferred.await(asked),
    release: Effect.asVoid(Deferred.succeed(released, undefined)),
  };
};

const lastText = (request: HeldRequest) =>
  request.input.messages
    .at(-1)
    ?.parts.flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("");

// S1 sent "print the report", whose first reply calls c1 with 80% of the window filled; the
// summary it starts is answered SUMMARY-1. Returns the run's request held while the summary
// was made, the render of S1 at that time, and the summary request.
const compactedMidRun = (kit: Kit) =>
  Effect.gen(function* () {
    yield* create();
    yield* kit.send(1, "print the report");
    yield* kit.answer(calling("c1", filled(0.8)));
    const { run, summary } = yield* runAndSummary(kit);
    const rendered = yield* render();
    yield* kit.reply(summary, text("SUMMARY-1", filled(0.05)));
    const [marker] = compactions(yield* untilCompactions(1));
    return { run, rendered, summary, marker };
  });

describe("a reply that filled more than 75% of the model's context window", () => {
  it.effect(
    "starts a summary beside the run: the run's next request goes out unchanged, the summary request is the render with one user message asking for the summary, and the compaction entry holds the render's through and the summary",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          const { run, rendered, summary, marker } = yield* compactedMidRun(kit);
          expect(run.input).toStrictEqual({
            model: rendered.model,
            system: rendered.system,
            tools: rendered.tools,
            messages: rendered.messages,
            cacheKey: rendered.cacheKey,
          });
          expect(shown(run.input.messages)).toEqual([
            "user: print the report",
            "assistant: call c1",
            "result c1: ok",
          ]);
          const { messages, ...rest } = summary.input;
          expect(rest).toStrictEqual({
            model: rendered.model,
            system: rendered.system,
            tools: rendered.tools,
            cacheKey: rendered.cacheKey,
          });
          expect(messages.slice(0, -1)).toStrictEqual(rendered.messages);
          expect(messages.at(-1)?.role).toBe("user");
          const instruction = lastText(summary) ?? "";
          for (const asked of [
            /goal/iu,
            /request/iu,
            /decision/iu,
            /files/iu,
            /next step/iu,
            /tools are not available/iu,
          ])
            expect(instruction).toMatch(asked);
          expect(marker?.data).toStrictEqual({
            upTo: rendered.through,
            summary: "SUMMARY-1",
            usage: filled(0.05),
          });
        }),
      ),
  );

  it.effect(
    "has the run's later requests send one user message with the summary in place of every entry up to the compaction, then the entries after it in order, and the run ends Done",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          const { run } = yield* compactedMidRun(kit);
          yield* kit.reply(run, calling("c2", filled(0.3)));
          const next = yield* nextRunRequest(kit);
          const [first, ...rest] = shown(next.input.messages);
          expect(first).toMatch(/^user: The conversation before this point is summarized below/u);
          expect(first).toContain("<summary>\nSUMMARY-1\n</summary>");
          expect(rest).toEqual(["assistant: call c2", "result c2: ok"]);
          expect(
            next.input.messages.flatMap(({ parts }) =>
              parts.filter(
                (part) => part.type === "text" && part.text.includes("print the report"),
              ),
            ),
          ).toEqual([]);
          yield* kit.reply(next, text("printed"));
          const ends = (yield* untilRunEnds(1)).filter(({ kind }) => kind === "run-end");
          expect(ends.map(({ data }) => data)).toEqual([{ _tag: "Done" }]);
        }),
      ),
  );

  it.effect(
    "starts no second summary for a reply to a request sent before the compaction, however full, nor for a reply to a later request that filled 30%",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          const { run } = yield* compactedMidRun(kit);
          yield* kit.reply(run, calling("c2", filled(0.8)));
          yield* kit.reply(yield* nextRunRequest(kit), calling("c3", filled(0.3)));
          yield* kit.reply(yield* nextRunRequest(kit), text("printed"));
          yield* untilRunEnds(1);
          yield* settle;
          expect(summaries(kit)).toHaveLength(1);
          expect(compactions(yield* readAll())).toHaveLength(1);
        }),
      ),
  );

  it.effect(
    "runs one summary at a time per session: more full replies while it runs start none, and it writes one compaction entry",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* create();
          yield* kit.send(1, "print the report");
          yield* kit.answer(calling("c1", filled(0.8)));
          const { run, summary } = yield* runAndSummary(kit);
          yield* kit.reply(run, calling("c2", filled(0.85)));
          yield* kit.reply(yield* nextRunRequest(kit), calling("c3", filled(0.9)));
          const last = yield* nextRunRequest(kit);
          yield* settle;
          expect(summaries(kit)).toHaveLength(1);
          yield* kit.reply(summary, text("SUMMARY-1"));
          yield* untilCompactions(1);
          yield* kit.reply(last, text("printed"));
          yield* untilRunEnds(1);
          yield* settle;
          expect(summaries(kit)).toHaveLength(1);
          expect(compactions(yield* readAll())).toHaveLength(1);
        }),
      ),
  );
});

describe("a full reply that ended a run", () => {
  it.effect(
    "starts a summary at the next render of the session, such as an aside's, and the summary outlives that render",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* create();
          yield* kit.send(1, "print the report");
          yield* kit.answer(text("printed", filled(0.8)));
          yield* untilRunEnds(1);
          yield* settle;
          expect(kit.seen).toHaveLength(1);
          const rendered = yield* render();
          const summary = yield* kit.next;
          expect(summary.input.messages.slice(0, -1)).toStrictEqual(rendered.messages);
          yield* kit.reply(summary, text("SUMMARY-1"));
          const [marker] = compactions(yield* untilCompactions(1));
          expect(marker?.data).toMatchObject({ upTo: rendered.through, summary: "SUMMARY-1" });
        }),
      ),
  );
});

describe("a run interrupted after a compaction made during it", () => {
  it.effect(
    "has the next request answer the call the run left without a result, as it would without the compaction",
    () =>
      withKernel(
        (kit) =>
          Effect.gen(function* () {
            const { run } = yield* compactedMidRun(kit);
            yield* kit.reply(run, calling("c2"));
            yield* kit.holding("c2");
            yield* Actions.call(LoopApi.actions.interrupt, { session: S1 });
            yield* kit.send(2, "go on");
            const next = yield* nextRunRequest(kit);
            expect(shown(next.input.messages).slice(1)).toEqual([
              "assistant: call c2",
              "result c2: interrupted: the run ended",
              "user: go on",
            ]);
          }),
        { held: ["c2"] },
      ),
  );
});

describe("a reply that filled 75% of the model's context window or less", () => {
  it.effect("starts no summary and writes no compaction entry", () =>
    withKernel((kit) =>
      Effect.gen(function* () {
        yield* create();
        yield* kit.send(1, "print the report");
        yield* kit.answer(calling("c1", filled(0.75)));
        yield* kit.reply(yield* nextRunRequest(kit), text("printed"));
        yield* untilRunEnds(1);
        yield* settle;
        expect(kit.seen).toHaveLength(2);
        expect(compactions(yield* readAll())).toEqual([]);
      }),
    ),
  );
});

describe("a model whose context window pico/models/check does not know", () => {
  it.effect("starts no summary, however full its replies", () =>
    withKernel(
      (kit) =>
        Effect.gen(function* () {
          yield* create();
          yield* kit.send(1, "print the report");
          yield* kit.answer(calling("c1", filled(0.99)));
          yield* kit.reply(yield* nextRunRequest(kit), text("printed"));
          yield* untilRunEnds(1);
          yield* settle;
          expect(kit.seen).toHaveLength(2);
          expect(compactions(yield* readAll())).toEqual([]);
        }),
      { contextWindow: null },
    ),
  );
});

describe("a summary the model refuses", () => {
  it.effect.each([
    ["fails", failure("overloaded")],
    ["holds no text", replyWith([])],
  ] as const)(
    "when the summary call %s, writes no compaction entry, leaves the run to end Done, and starts no new summary until a reply has filled 10% more of the window than the one that started it, or a compaction succeeds",
    ([, refusal]) =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* create();
          yield* kit.send(1, "print the report");
          yield* kit.answer(calling("c1", filled(0.8)));
          const { run, summary } = yield* runAndSummary(kit);
          yield* kit.reply(summary, refusal);
          yield* kit.reply(run, calling("c2", filled(0.89)));
          const third = yield* nextRunRequest(kit);
          yield* settle;
          expect(summaries(kit)).toHaveLength(1);
          yield* kit.reply(third, calling("c3", filled(0.9)));
          const again = yield* runAndSummary(kit);
          expect(compactions(yield* readAll())).toEqual([]);
          yield* kit.reply(again.summary, text("SUMMARY-2"));
          yield* untilCompactions(1);
          yield* kit.reply(again.run, calling("c4", filled(0.1)));
          yield* kit.reply(yield* nextRunRequest(kit), calling("c5", filled(0.8)));
          const later = yield* runAndSummary(kit);
          yield* kit.reply(later.summary, text("SUMMARY-3"));
          yield* untilCompactions(2);
          yield* kit.reply(later.run, text("printed"));
          const entries = yield* untilRunEnds(1);
          expect(entries.filter(({ kind }) => kind === "run-end").map(({ data }) => data)).toEqual([
            { _tag: "Done" },
          ]);
          expect(compactions(entries).map(({ data }) => data)).toMatchObject([
            { summary: "SUMMARY-2" },
            { summary: "SUMMARY-3" },
          ]);
        }),
      ),
  );

  it.effect(
    "holds back no compact, and a compact that succeeds lets the next full reply start a summary",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* create();
          yield* kit.send(1, "print the report");
          yield* kit.answer(calling("c1", filled(0.8)));
          const { run, summary } = yield* runAndSummary(kit);
          yield* kit.reply(summary, failure("overloaded"));
          yield* kit.reply(run, calling("c2", filled(0.1)));
          const held = yield* nextRunRequest(kit);
          const compacting = yield* Effect.forkChild(compact());
          yield* kit.answer(text("SUMMARY-M"));
          expect(yield* Fiber.join(compacting)).toMatchObject({ _tag: "Compacted" });
          yield* kit.reply(held, calling("c3", filled(0.8)));
          yield* kit.reply(yield* nextRunRequest(kit), calling("c4", filled(0.8)));
          const again = yield* runAndSummary(kit);
          yield* kit.reply(again.summary, text("SUMMARY-2"));
          yield* untilCompactions(2);
          yield* kit.reply(again.run, text("printed"));
          yield* untilRunEnds(1);
        }),
      ),
  );

  it.effect(
    "with a tool call runs no tool: the call gets a failed result and the model is asked once more, and the compaction holds the text it then writes",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* create();
          yield* kit.send(1, "print the report");
          yield* kit.answer(calling("c1", filled(0.8)));
          const { run, summary } = yield* runAndSummary(kit);
          yield* kit.reply(summary, calling("s1", filled(0.05)));
          const retry = yield* kit.next;
          expect(retry.input.messages.slice(0, -2)).toStrictEqual(summary.input.messages);
          const [asked, answered] = retry.input.messages.slice(-2);
          expect(asked).toMatchObject({
            role: "assistant",
            parts: [{ type: "call", id: "s1" }],
          });
          expect(answered).toMatchObject({ role: "result", call: "s1", failed: true });
          expect(shown(retry.input.messages).at(-1)).toMatch(/tools are not available/iu);
          yield* kit.reply(retry, text("SUMMARY-1", filled(0.06)));
          const [marker] = compactions(yield* untilCompactions(1));
          expect(marker?.data).toMatchObject({
            summary: "SUMMARY-1",
            usage: {
              input: filled(0.05).input + filled(0.06).input,
              output: 100,
              cacheRead: filled(0.05).cacheRead + filled(0.06).cacheRead,
              cacheWrite: filled(0.05).cacheWrite + filled(0.06).cacheWrite,
            },
          });
          yield* kit.reply(run, text("printed"));
          yield* untilRunEnds(1);
          expect(kit.ran).toEqual(["c1"]);
        }),
      ),
  );
});

describe("the lookup of the model's context window", () => {
  it.effect(
    "holds back none of the run's requests: the run's next request goes out while it is unanswered, and the summary starts once it answers",
    () =>
      Effect.gen(function* () {
        const asked = Deferred.makeUnsafe<void>();
        const answered = Deferred.makeUnsafe<void>();
        yield* withKernel(
          (kit) =>
            Effect.gen(function* () {
              yield* create();
              yield* kit.send(1, "print the report");
              yield* kit.answer(calling("c1", filled(0.8)));
              yield* Deferred.await(asked);
              yield* settle;
              expect(kit.seen.map(isSummaryRequest)).toEqual([false, false]);
              const run = yield* nextRunRequest(kit);
              yield* Deferred.succeed(answered, undefined);
              const summary = yield* kit.next;
              expect(isSummaryRequest(summary.input)).toBe(true);
              yield* kit.reply(summary, text("SUMMARY-1"));
              expect(compactions(yield* untilCompactions(1))).toHaveLength(1);
              yield* kit.reply(run, text("printed"));
              yield* untilRunEnds(1);
            }),
          {
            beforeCheck: Effect.andThen(
              Deferred.succeed(asked, undefined),
              Deferred.await(answered),
            ),
          },
        );
      }),
  );

  it.effect(
    "while it waits, keeps a render of the session from starting another, and the one summary starts once the lookup answers, after a reply to a request sent before it and one after it",
    () =>
      Effect.gen(function* () {
        const check = firstCheckHeld();
        yield* withKernel(
          (kit) =>
            Effect.gen(function* () {
              yield* create();
              yield* kit.send(1, "print the report");
              yield* kit.answer(calling("c1", filled(0.8)));
              yield* check.asked;
              const run = yield* nextRunRequest(kit);
              yield* render();
              yield* settle;
              expect(summaries(kit)).toEqual([]);
              yield* kit.reply(run, calling("c2", filled(0.8)));
              yield* kit.reply(yield* nextRunRequest(kit), text("printed", filled(0.3)));
              yield* untilRunEnds(1);
              yield* check.release;
              const summary = yield* kit.next;
              expect(isSummaryRequest(summary.input)).toBe(true);
              yield* kit.reply(summary, text("SUMMARY-1"));
              yield* untilCompactions(1);
              yield* settle;
              expect(summaries(kit)).toHaveLength(1);
              expect(compactions(yield* readAll())).toHaveLength(1);
            }),
          { beforeCheck: check.beforeCheck },
        );
      }),
  );

  it.effect("stops when the session is archived while it waits, starting no summary", () =>
    Effect.gen(function* () {
      const check = firstCheckHeld();
      yield* withKernel(
        (kit) =>
          Effect.gen(function* () {
            yield* create();
            yield* kit.send(1, "print the report");
            yield* kit.answer(calling("c1", filled(0.8)));
            yield* check.asked;
            yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
            yield* check.release;
            yield* settle;
            expect(summaries(kit)).toEqual([]);
            expect(compactions(yield* readAll())).toEqual([]);
          }),
        { beforeCheck: check.beforeCheck },
      );
    }),
  );

  it.effect("when it fails, starts no summary and the run goes on to Done", () =>
    withKernel(
      (kit) =>
        Effect.gen(function* () {
          yield* create();
          yield* kit.send(1, "print the report");
          yield* kit.answer(calling("c1", filled(0.8)));
          const next = yield* nextRunRequest(kit);
          yield* kit.reply(next, text("printed", filled(0.85)));
          const ends = (yield* untilRunEnds(1)).filter(({ kind }) => kind === "run-end");
          expect(ends.map(({ data }) => data)).toEqual([{ _tag: "Done" }]);
          yield* settle;
          expect(summaries(kit)).toEqual([]);
          expect(compactions(yield* readAll())).toEqual([]);
        }),
      {
        beforeCheck: Effect.fail(ActionFailed.failed("the catalog no longer lists claude-fable-5")),
      },
    ),
  );
});

describe("a compaction written after the reply that filled the window", () => {
  it.effect(
    "while the request that holds the reply is rendered keeps that reply from starting a summary",
    () =>
      Effect.gen(function* () {
        const held = Deferred.makeUnsafe<void>();
        const released = Deferred.makeUnsafe<void>();
        yield* withKernel(
          (kit) =>
            Effect.gen(function* () {
              yield* create();
              const first = yield* kit.send(1, "print the report");
              yield* kit.answer(calling("c1", filled(0.8)));
              yield* Deferred.await(held);
              yield* Actions.call(TranscriptApi.actions.write, {
                session: S1,
                entries: [
                  {
                    kind: "compaction",
                    data: { upTo: first, summary: "SUMMARY-0", usage: filled(0.05) },
                  },
                ],
              });
              yield* Deferred.succeed(released, undefined);
              yield* kit.reply(yield* untilRunRequest(kit), text("printed"));
              yield* untilRunEnds(1);
              yield* settle;
              expect(summaries(kit)).toEqual([]);
              expect(compactions(yield* readAll())).toHaveLength(1);
            }),
          {
            beforeRequest: (nth) =>
              nth === 2
                ? Effect.andThen(Deferred.succeed(held, undefined), Deferred.await(released))
                : Effect.void,
          },
        );
      }),
  );

  it.effect("and then hidden by a rewind keeps no later reply from starting a summary", () =>
    withKernel((kit) =>
      Effect.gen(function* () {
        yield* create();
        yield* kit.send(1, "first");
        yield* kit.answer(text("one"));
        yield* untilRunEnds(1);
        const second = yield* kit.send(2, "second");
        yield* kit.answer(text("two"));
        yield* untilRunEnds(2);
        const compacting = yield* Effect.forkChild(compact());
        yield* kit.answer(text("SUMMARY-1"));
        expect(yield* Fiber.join(compacting)).toMatchObject({ _tag: "Compacted" });
        yield* Actions.call(RewindApi.actions.to, { session: S1, input: second });
        yield* kit.send(3, "third");
        yield* kit.answer(calling("c1", filled(0.8)));
        const { run, summary } = yield* runAndSummary(kit);
        expect(shown(summary.input.messages).slice(0, -1)).toEqual([
          "user: first",
          "assistant: one",
          "user: third",
          "assistant: call c1",
          "result c1: ok",
        ]);
        yield* kit.reply(summary, text("SUMMARY-2"));
        yield* untilCompactions(2);
        yield* kit.reply(run, text("printed"));
        yield* untilRunEnds(3);
      }),
    ),
  );
});
