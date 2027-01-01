import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import { type ActionFailed, Actions } from "@usepico/kernel-api";
import { InputId, LoopApi } from "@usepico/loop/api";
import { RewindApi } from "@usepico/rewind/api";
import { Seq, TranscriptApi } from "@usepico/transcript/api";
import {
  calling,
  compact,
  compactions,
  completions,
  create,
  filled,
  fable,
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
    "leaves the render's tail out of the summary request, and the next run's request has it again",
    () =>
      withKernel(
        (kit) =>
          Effect.gen(function* () {
            yield* twoRuns(kit);
            const compacting = yield* Effect.forkChild(compact());
            const asked = yield* kit.answer(text("SUMMARY-1"));
            expect(yield* Fiber.join(compacting)).toMatchObject({ _tag: "Compacted" });
            expect(asked.tail).toBeUndefined();
            expect(shown(asked.messages).join("\n")).not.toContain("state: printer idle");
            expect(kit.seen.slice(0, 2).map(({ tail }) => tail)).toStrictEqual([
              ["state: printer idle"],
              ["state: printer idle"],
            ]);
            yield* kit.send(3, "third");
            const next = yield* kit.answer(text("three"));
            expect(next.tail).toStrictEqual(["state: printer idle"]);
          }),
        { tail: "state: printer idle" },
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

  it.effect(
    "answers NoSession on a session that does not exist and Empty on one with no reply from its model, calling no model for either",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          expect(yield* compact(S9)).toStrictEqual({ _tag: "NoSession" });
          yield* create();
          expect(yield* compact()).toStrictEqual({ _tag: "Empty" });
          yield* settle;
          expect(kit.seen).toEqual([]);
        }),
      ),
  );

  it.effect(
    "sends the render with the summary request appended, answers Compacted with the render's through, and has the next run's request send the summary in place of the history; a second compaction summarizes the first summary with what came after it, and later requests send only the second",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* twoRuns(kit);
          const rendered = yield* render();
          const compacting = yield* Effect.forkChild(compact());
          const first = yield* kit.answer(text("SUMMARY-1"));
          expect(isSummaryRequest(first)).toBe(true);
          expect(first.messages.slice(0, -1)).toStrictEqual(rendered.messages);
          expect(yield* Fiber.join(compacting)).toStrictEqual({
            _tag: "Compacted",
            upTo: rendered.through,
          });
          yield* kit.send(3, "third");
          const next = shown((yield* kit.answer(text("three"))).messages);
          const [carrier, ...rest] = next;
          expect(carrier).toMatch(/^user: The conversation before this point is summarized below/u);
          expect(carrier).toContain("<summary>\nSUMMARY-1\n</summary>");
          expect(rest).toEqual(["user: third"]);
          for (const gone of ["first", "one", "second", "two"])
            expect(next.filter((said) => said.endsWith(`: ${gone}`))).toEqual([]);
          yield* untilRunEnds(3);
          const again = yield* Effect.forkChild(compact());
          const second = shown((yield* kit.answer(text("SUMMARY-2"))).messages);
          expect(second.slice(1, -1)).toEqual(["user: third", "assistant: three"]);
          expect(summaryOf(second)[0]).toContain("SUMMARY-1");
          yield* Fiber.join(again);
          yield* kit.send(4, "fourth");
          const said = shown((yield* kit.answer(text("four"))).messages);
          expect(summaryOf(said)).toHaveLength(1);
          expect(said[0]).toContain("SUMMARY-2");
          expect(said.slice(1)).toEqual(["user: fourth"]);
        }),
      ),
  );

  it.effect(
    "summarizes a session whose only message is an image without a text, and the next run's request sends the summary in place of the image",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* create();
          const image = {
            session: S1,
            hash: "a".repeat(64),
            mime: "image/png",
            width: 40,
            height: 30,
          } as const;
          const input = yield* Schema.decodeEffect(LoopApi.actions.send.input)({
            session: S1,
            id: "01KDVDNAZ9GMVY4WD7SY5WWXH1",
            text: "",
            images: [image],
          }).pipe(Effect.orDie);
          yield* Actions.call(LoopApi.actions.send, input);
          yield* kit.answer(text("A shelf."));
          yield* untilRunEnds(1);
          const compacting = yield* Effect.forkChild(compact());
          const asked = yield* kit.answer(text("SUMMARY-1"));
          expect(asked.messages[0]).toStrictEqual({
            role: "user",
            parts: [{ type: "image", ...image }],
          });
          expect(yield* Fiber.join(compacting)).toMatchObject({ _tag: "Compacted" });
          yield* kit.send(2, "second");
          const next = yield* kit.answer(text("two"));
          expect(next.messages.map(({ parts }) => parts.map(({ type }) => type))).toStrictEqual([
            ["text"],
            ["text"],
          ]);
          expect(shown(next.messages)[0]).toContain("SUMMARY-1");
        }),
      ),
  );

  it.effect(
    "fails and writes no compaction when the model call fails or its reply holds no text, and the completion entries hold the error and the tokens the blank summary used",
    () =>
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
          expect(completions(yield* readAll())).toStrictEqual([
            {
              purpose: "compaction",
              model: fable,
              error: { _tag: "Rejected", message: "overloaded" },
            },
            { purpose: "compaction", model: fable, usage: filled(0.1) },
          ]);
        }),
      ),
  );
});

describe("pico/compaction with pico/rewind", () => {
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
    "while a compact that started during the delete runs, writes its summary nowhere, and the compact answers Dropped Deleted",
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

describe("a compact of a line that holds a notice a rewind kept", () => {
  it.effect(
    "summarizes the notice with the conversation, and the next request holds the summary and no copy of the notice",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* create();
          yield* kit.send(1, "first");
          yield* kit.answer(text("one"));
          yield* untilRunEnds(1);
          const start = (yield* readAll()).at(-1)?.seq ?? Seq.make(0);
          const second = yield* kit.send(2, "second");
          yield* kit.answer(text("two"));
          yield* untilRunEnds(2);
          yield* Actions.call(LoopApi.actions.notify, {
            session: S1,
            id: InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXN1"),
            text: "14 PASSED",
            start,
          });
          yield* kit.answer(text("noted"));
          yield* untilRunEnds(3);
          yield* Actions.call(RewindApi.actions.to, { session: S1, input: second });
          yield* kit.send(3, "third");
          yield* kit.answer(text("three"));
          yield* untilRunEnds(4);
          const compacting = yield* Effect.forkChild(compact());
          const summary = yield* kit.answer(text("SUMMARY"));
          expect(shown(summary.messages).slice(0, -1)).toEqual([
            "user: first",
            "assistant: one",
            "user: [from test/ui]\n14 PASSED",
            "user: third",
            "assistant: three",
          ]);
          expect(yield* Fiber.join(compacting)).toMatchObject({ _tag: "Compacted" });
          yield* kit.send(4, "fourth");
          const next = shown((yield* kit.answer(text("four"))).messages);
          expect(next.filter((message) => message.includes("14 PASSED"))).toEqual([]);
          expect(next.filter((message) => message.includes("SUMMARY"))).toHaveLength(1);
          expect(next.at(-1)).toBe("user: fourth");
        }),
      ),
  );
});
