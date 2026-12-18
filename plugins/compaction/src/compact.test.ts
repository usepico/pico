import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { type ActionFailed, Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { RewindApi } from "@usepico/rewind/api";
import { type Seq, TranscriptApi } from "@usepico/transcript/api";
import {
  calling,
  compact,
  compactions,
  create,
  failure,
  failureOf,
  isSummaryRequest,
  type Kit,
  readAll,
  render,
  S1,
  S9,
  settle,
  shown,
  text,
  untilRunEnds,
  withKernel,
} from "../test/compaction.ts";

// S1 idle after two Done runs: "first" answered "one", then "second" answered "two". Returns
// the seqs of the two inputs.
const twoRuns = (kit: Kit) =>
  Effect.gen(function* () {
    yield* create();
    const first = yield* kit.send(1, "first");
    yield* kit.answer(text("one"));
    yield* untilRunEnds(1);
    const second = yield* kit.send(2, "second");
    yield* kit.answer(text("two"));
    yield* untilRunEnds(2);
    return { first, second };
  });

const summaryOf = (messages: ReadonlyArray<string>) =>
  messages.filter((message) => message.includes("<summary>"));

describe("pico/compaction/compact", () => {
  it.effect(
    "on an idle session sends the render with the summary request appended, answers Compacted with the render's through, and the next run's request sends the summary in place of the history",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* twoRuns(kit);
          const rendered = yield* render();
          const compacting = yield* Effect.forkChild(compact());
          const summary = yield* kit.answer(text("SUMMARY-1"));
          expect(isSummaryRequest(summary)).toBe(true);
          expect(summary.messages.slice(0, -1)).toStrictEqual(rendered.messages);
          expect(yield* Fiber.join(compacting)).toStrictEqual({
            _tag: "Compacted",
            upTo: rendered.through,
          });
          yield* kit.send(3, "third");
          const next = yield* kit.answer(text("three"));
          const [first, ...rest] = shown(next.messages);
          expect(first).toMatch(/^user: The conversation before this point is summarized below/u);
          expect(first).toContain("<summary>\nSUMMARY-1\n</summary>");
          expect(rest).toEqual(["user: third"]);
          for (const gone of ["first", "one", "second", "two"])
            expect(shown(next.messages).filter((said) => said.endsWith(`: ${gone}`))).toEqual([]);
        }),
      ),
  );

  it.effect(
    "answers Busy while a compaction of the session runs, then Empty right after it, calling no model for either",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* twoRuns(kit);
          const compacting = yield* Effect.forkChild(compact());
          const held = yield* kit.next;
          expect(yield* compact()).toStrictEqual({ _tag: "Busy" });
          yield* kit.reply(held, text("SUMMARY-1"));
          expect(yield* Fiber.join(compacting)).toMatchObject({ _tag: "Compacted" });
          expect(yield* compact()).toStrictEqual({ _tag: "Empty" });
          yield* settle;
          expect(kit.seen).toHaveLength(3);
        }),
      ),
  );

  it.effect("answers Empty on a session with no reply from its model, calling no model", () =>
    withKernel((kit) =>
      Effect.gen(function* () {
        yield* create();
        expect(yield* compact()).toStrictEqual({ _tag: "Empty" });
        yield* settle;
        expect(kit.seen).toEqual([]);
      }),
    ),
  );

  it.effect("answers NoSession on a session that does not exist, calling no model", () =>
    withKernel((kit) =>
      Effect.gen(function* () {
        expect(yield* compact(S9)).toStrictEqual({ _tag: "NoSession" });
        yield* settle;
        expect(kit.seen).toEqual([]);
      }),
    ),
  );

  it.effect(
    "a second compaction summarizes the first summary with what came after it, and later requests send only the second",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* twoRuns(kit);
          const compacting = yield* Effect.forkChild(compact());
          yield* kit.answer(text("SUMMARY-1"));
          yield* Fiber.join(compacting);
          yield* kit.send(3, "third");
          yield* kit.answer(text("three"));
          yield* untilRunEnds(3);
          const again = yield* Effect.forkChild(compact());
          const summary = yield* kit.answer(text("SUMMARY-2"));
          expect(shown(summary.messages).slice(1, -1)).toEqual(["user: third", "assistant: three"]);
          expect(summaryOf(shown(summary.messages))[0]).toContain("SUMMARY-1");
          yield* Fiber.join(again);
          yield* kit.send(4, "fourth");
          const next = yield* kit.answer(text("four"));
          const said = shown(next.messages);
          expect(summaryOf(said)).toHaveLength(1);
          expect(said[0]).toContain("SUMMARY-2");
          expect(said.slice(1)).toEqual(["user: fourth"]);
        }),
      ),
  );

  it.effect("fails and writes nothing when the model call fails or its reply holds no text", () =>
    withKernel((kit) =>
      Effect.gen(function* () {
        yield* twoRuns(kit);
        const failing = yield* Effect.forkChild(failureOf(compact()));
        yield* kit.answer(failure("overloaded"));
        expect((yield* Fiber.join(failing)).message).toContain("overloaded");
        const empty = yield* Effect.forkChild(failureOf(compact()));
        yield* kit.answer(text(" "));
        expect((yield* Fiber.join(empty)).message).toContain("no summary");
        expect(compactions(yield* readAll())).toEqual([]);
      }),
    ),
  );
});

describe("pico/compaction with pico/rewind", () => {
  it.effect(
    "a rewind to an input at or before the compaction brings back the full history before it, with no summary",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          const { second } = yield* twoRuns(kit);
          const compacting = yield* Effect.forkChild(compact());
          yield* kit.answer(text("SUMMARY-1"));
          yield* Fiber.join(compacting);
          expect(
            yield* Actions.call(RewindApi.actions.to, { session: S1, input: second }),
          ).toMatchObject({ _tag: "Rewound" });
          yield* kit.send(3, "third");
          const next = yield* kit.answer(text("three"));
          expect(shown(next.messages)).toEqual(["user: first", "assistant: one", "user: third"]);
        }),
      ),
  );

  it.effect(
    "a rewind to an input at or before the render's through while the summary is made drops it: compact answers Dropped Rewound and writes nothing",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          const { second } = yield* twoRuns(kit);
          const compacting = yield* Effect.forkChild(compact());
          const held = yield* kit.next;
          yield* Actions.call(RewindApi.actions.to, { session: S1, input: second });
          yield* kit.reply(held, text("SUMMARY-1"));
          expect(yield* Fiber.join(compacting)).toStrictEqual({
            _tag: "Dropped",
            reason: "Rewound",
          });
          expect(compactions(yield* readAll())).toEqual([]);
        }),
      ),
  );
});

describe("a rewind between pico/compaction's last check and its write", () => {
  it.effect("makes the write conflict, so compact answers Dropped Rewound and writes nothing", () =>
    Effect.gen(function* () {
      let second: Seq | undefined;
      yield* withKernel(
        (kit) =>
          Effect.gen(function* () {
            second = (yield* twoRuns(kit)).second;
            const compacting = yield* Effect.forkChild(compact());
            yield* kit.answer(text("SUMMARY-1"));
            expect(yield* Fiber.join(compacting)).toStrictEqual({
              _tag: "Dropped",
              reason: "Rewound",
            });
            expect(compactions(yield* readAll())).toEqual([]);
          }),
        {
          beforeWrite: Effect.suspend(() =>
            second === undefined
              ? Effect.die("no input to rewind to")
              : Effect.asVoid(Actions.call(RewindApi.actions.to, { session: S1, input: second })),
          ),
        },
      );
    }),
  );
});

describe("a compaction that another is written before", () => {
  it.effect("answers Dropped Superseded and writes nothing", () =>
    withKernel((kit) =>
      Effect.gen(function* () {
        yield* twoRuns(kit);
        const rendered = yield* render();
        const compacting = yield* Effect.forkChild(compact());
        const held = yield* kit.next;
        const other = {
          upTo: rendered.through,
          summary: "OTHER",
          usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
        };
        yield* Actions.call(TranscriptApi.actions.write, {
          session: S1,
          entries: [{ kind: "compaction", data: other }],
        });
        yield* kit.reply(held, text("SUMMARY-1"));
        expect(yield* Fiber.join(compacting)).toStrictEqual({
          _tag: "Dropped",
          reason: "Superseded",
        });
        expect(compactions(yield* readAll()).map(({ data }) => data)).toEqual([other]);
      }),
    ),
  );
});

describe("archiving or deleting a session", () => {
  it.effect.each(["Archived", "Deleted"] as const)(
    "stops its compaction, which answers Dropped %s and writes nothing",
    (reason) =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* twoRuns(kit);
          const compacting = yield* Effect.forkChild(compact());
          const held = yield* kit.next;
          yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
          if (reason === "Deleted") {
            expect(yield* Fiber.join(compacting)).toStrictEqual({
              _tag: "Dropped",
              reason: "Archived",
            });
            const again = yield* Effect.forkChild(compact());
            const second = yield* kit.next;
            expect(yield* Actions.call(LoopApi.actions.delete, { session: S1 })).toStrictEqual({
              _tag: "Deleted",
            });
            expect(yield* Fiber.join(again)).toStrictEqual({ _tag: "Dropped", reason });
            yield* kit.reply(second, text("SUMMARY-2"));
          } else expect(yield* Fiber.join(compacting)).toStrictEqual({ _tag: "Dropped", reason });
          yield* kit.reply(held, text("SUMMARY-1"));
          yield* settle;
          expect(compactions(yield* readAll())).toEqual([]);
        }),
      ),
  );
});

describe("deleting a session", () => {
  const deleting = Deferred.makeUnsafe<void>();
  const deleted = Deferred.makeUnsafe<void>();
  it.effect(
    "while a compact that started during the delete runs, keeps its summary out of the session created again with the same id, and the compact answers Dropped Deleted",
    () =>
      withKernel(
        (kit) =>
          Effect.gen(function* () {
            yield* twoRuns(kit);
            yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
            const deletion = yield* Effect.forkChild(
              Actions.call(LoopApi.actions.delete, { session: S1 }),
            );
            yield* Deferred.await(deleting);
            const compacting = yield* Effect.forkChild(compact());
            const summary = yield* requestOf(kit, compacting);
            yield* Deferred.succeed(deleted, undefined);
            expect(yield* Fiber.join(deletion)).toStrictEqual({ _tag: "Deleted" });
            expect(yield* create()).toStrictEqual({ _tag: "Created" });
            yield* kit.reply(summary, text("SUMMARY-1"));
            expect(yield* Fiber.join(compacting)).toStrictEqual({
              _tag: "Dropped",
              reason: "Deleted",
            });
            expect(compactions(yield* readAll())).toEqual([]);
          }),
        {
          whileDeleting: Effect.andThen(
            Deferred.succeed(deleting, undefined),
            Deferred.await(deleted),
          ),
        },
      ),
  );
});

// The result of effect, or "model request" when a model request comes first.
const withoutModel = <A, R>(kit: Kit, effect: Effect.Effect<A, ActionFailed, R>) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(effect);
    return yield* Effect.raceFirst(
      Fiber.join(fiber),
      Effect.as(kit.next, "model request" as const),
    );
  });

// The model request the compact in fiber sends; dies naming its answer when it answers first.
const requestOf = <A extends { readonly _tag: string }, E>(kit: Kit, fiber: Fiber.Fiber<A, E>) =>
  Effect.gen(function* () {
    const raced = yield* Effect.raceFirst(
      Effect.map(Fiber.join(fiber), (answer) => ({ answer })),
      Effect.map(kit.next, (request) => ({ request })),
    );
    if ("answer" in raced) return yield* Effect.die(`compact answered ${raced.answer._tag}`);
    return raced.request;
  });

describe("a compact after a compaction", () => {
  it.effect(
    "summarizes the first summary with a reply that landed after its upTo while it was made, and answers Compacted with the render's through",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* create();
          yield* kit.send(1, "print the report");
          yield* kit.answer(calling("c1"));
          const run = yield* kit.next;
          const compacting = yield* Effect.forkChild(compact());
          const summary = yield* kit.next;
          yield* kit.reply(run, text("printed"));
          yield* untilRunEnds(1);
          yield* kit.reply(summary, text("SUMMARY-1"));
          expect(yield* Fiber.join(compacting)).toMatchObject({ _tag: "Compacted" });
          const rendered = yield* render();
          const again = yield* Effect.forkChild(compact());
          const second = yield* requestOf(kit, again);
          yield* kit.reply(second, text("SUMMARY-2"));
          const said = shown(second.input.messages).slice(0, -1);
          expect(said).toHaveLength(2);
          expect(said[0]).toContain("<summary>\nSUMMARY-1\n</summary>");
          expect(said[1]).toBe("assistant: printed");
          expect(yield* Fiber.join(again)).toStrictEqual({
            _tag: "Compacted",
            upTo: rendered.through,
          });
        }),
      ),
  );

  it.effect(
    "answers Empty, calling no model, while a reply to the request the compaction summarized runs its tool call",
    () =>
      withKernel(
        (kit) =>
          Effect.gen(function* () {
            yield* create();
            yield* kit.send(1, "print the report");
            yield* kit.answer(calling("c1"));
            const run = yield* kit.next;
            const first = yield* Effect.forkChild(compact());
            yield* kit.answer(text("SUMMARY-1"));
            const compacted = yield* Fiber.join(first);
            yield* kit.reply(run, calling("c2"));
            yield* kit.holding("c2");
            expect(compacted).toStrictEqual({ _tag: "Compacted", upTo: (yield* render()).through });
            expect(yield* withoutModel(kit, compact())).toStrictEqual({ _tag: "Empty" });
            expect(compactions(yield* readAll())).toHaveLength(1);
          }),
        { held: ["c2"] },
      ),
  );

  it.effect(
    "made while a reply to a request rendered after the compaction's render runs its tool call summarizes the history up to that request and answers Compacted",
    () =>
      withKernel(
        (kit) =>
          Effect.gen(function* () {
            yield* create();
            yield* kit.send(1, "print the report");
            yield* kit.answer(calling("c1"));
            const answered = yield* kit.next;
            const first = yield* Effect.forkChild(compact());
            const summary = yield* kit.next;
            yield* kit.reply(answered, calling("c2"));
            const run = yield* kit.next;
            yield* kit.reply(summary, text("SUMMARY-1"));
            const compacted = yield* Fiber.join(first);
            yield* kit.reply(run, calling("c3"));
            yield* kit.holding("c3");
            const rendered = yield* render();
            expect(compacted).toMatchObject({ _tag: "Compacted" });
            expect((compacted as { upTo: number }).upTo).toBeLessThan(rendered.through);
            const second = yield* Effect.forkChild(compact());
            const request = yield* requestOf(kit, second);
            yield* kit.reply(request, text("SUMMARY-2"));
            expect(shown(request.input.messages).slice(0, -1)).toEqual([
              "user: print the report",
              "assistant: call c1",
              "result c1: ok",
              "assistant: call c2",
              "result c2: ok",
            ]);
            expect(yield* Fiber.join(second)).toStrictEqual({
              _tag: "Compacted",
              upTo: rendered.through,
            });
            expect(
              compactions(yield* readAll()).map(
                ({ data }) => (data as { summary: string }).summary,
              ),
            ).toEqual(["SUMMARY-1", "SUMMARY-2"]);
          }),
        { held: ["c3"] },
      ),
  );
});

describe("a compact after a rewind", () => {
  it.effect("answers Empty, calling no model, when the rewind hid every reply", () =>
    withKernel((kit) =>
      Effect.gen(function* () {
        const { first } = yield* twoRuns(kit);
        yield* Actions.call(RewindApi.actions.to, { session: S1, input: first });
        expect(yield* withoutModel(kit, compact())).toStrictEqual({ _tag: "Empty" });
      }),
    ),
  );

  it.effect(
    "to an input before the newest compaction summarizes the history the rewind left, with no summary in it",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          const { second } = yield* twoRuns(kit);
          const compacting = yield* Effect.forkChild(compact());
          yield* kit.answer(text("SUMMARY-1"));
          yield* Fiber.join(compacting);
          yield* Actions.call(RewindApi.actions.to, { session: S1, input: second });
          const again = yield* Effect.forkChild(compact());
          const summary = yield* kit.answer(text("SUMMARY-2"));
          expect(shown(summary.messages).slice(0, -1)).toEqual(["user: first", "assistant: one"]);
          expect(yield* Fiber.join(again)).toMatchObject({ _tag: "Compacted" });
        }),
      ),
  );
});
