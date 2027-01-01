import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { ActionFailed, Actions } from "@usepico/kernel-api";
import { CompactionApi, type ContextUsage } from "@usepico/compaction/api";
import { LoopApi } from "@usepico/loop/api";
import { ModelRef, type Usage } from "@usepico/models/api";
import { RewindApi } from "@usepico/rewind/api";
import { rewindBefore } from "@usepico/rewind/testing";
import { Seq, SessionId, TranscriptApi } from "@usepico/transcript/api";
import {
  calling,
  compact,
  create,
  fable,
  failure,
  isSummaryRequest,
  type Kit,
  S1,
  settle,
  text,
  untilRunEnds,
  withKernel,
} from "../test/compaction.ts";

const usage = (input: number, cacheRead = 0, cacheWrite = 0, output = 900): Usage => ({
  input,
  output,
  cacheRead,
  cacheWrite,
});

const watch = (session = S1) =>
  Effect.gen(function* () {
    const items = yield* Queue.unbounded<ContextUsage | null>();
    const stream = yield* Actions.subscribe(CompactionApi.actions.context, { session });
    const ended = yield* Stream.runForEach(stream, (item) => Queue.offer(items, item)).pipe(
      Effect.forkChild,
    );
    return { items, next: Queue.take(items), ended };
  });

const line = (used: number | null, contextWindow = 200_000, compactsAbove = 150_000) => ({
  used,
  contextWindow,
  compactsAbove,
});

// One run: sends the nth input and has the model answer with the reply, then waits for the run to end.
const run = (kit: Kit, nth: number, reply: ReturnType<typeof text>) =>
  Effect.gen(function* () {
    const input = yield* kit.send(nth, `message ${nth}`);
    yield* kit.answer(reply);
    yield* untilRunEnds(nth);
    return input;
  });

const session = (n: number) => SessionId.make(`01KDVDNA006WS0A7AS7VS1T4T${"0123456789ABCDEFG"[n]}`);

describe("pico/compaction/context", () => {
  it.effect(
    "sends null before a reply, then the tokens the newest reply's request sent without its output, and nothing when a reply leaves them as they were",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* create();
          const { next } = yield* watch();
          expect(yield* next).toBeNull();
          yield* run(kit, 1, text("one", usage(4_000, 60_000, 0, 900)));
          expect(yield* next).toStrictEqual(line(64_000));
          yield* run(kit, 2, text("two", usage(64_000)));
          yield* run(kit, 3, text("three", usage(4_000, 60_000, 1_000)));
          expect(yield* next).toStrictEqual(line(65_000));
        }),
      ),
  );

  it.effect(
    "reports the line above which pico compacts the session, which it does only above that and not at it",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* create();
          const { next } = yield* watch();
          yield* next;
          yield* run(kit, 1, text("one", usage(150_000)));
          expect(yield* next).toStrictEqual(line(150_000));
          yield* run(kit, 2, text("two", usage(150_001)));
          expect(yield* next).toStrictEqual(line(150_001));
          yield* settle;
          expect(
            kit.seen.filter(({ messages }) => messages.length > 0).some(isSummaryRequest),
          ).toBe(false);
          yield* kit.send(3, "message 3");
          const [first, second] = [yield* kit.next, yield* kit.next];
          expect([first, second].filter((request) => isSummaryRequest(request.input))).toHaveLength(
            1,
          );
        }),
      ),
  );

  it.effect(
    "sends null for used after a compaction and the number of the next reply, and a reply that began before the compaction brings back no number",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* create();
          const { next } = yield* watch();
          yield* next;
          yield* run(kit, 1, text("one", usage(64_000)));
          expect(yield* next).toStrictEqual(line(64_000));

          yield* kit.send(2, "message 2");
          const late = yield* kit.next;
          const compacting = yield* Effect.forkChild(compact());
          yield* kit.answer(text("SUMMARY-1"));
          yield* Fiber.join(compacting);
          expect(yield* next).toStrictEqual(line(null));
          yield* kit.reply(late, text("late", usage(120_000)));
          yield* untilRunEnds(2);
          yield* settle;

          yield* run(kit, 3, text("three", usage(20_000)));
          expect(yield* next).toStrictEqual(line(20_000));
        }),
      ),
  );

  it.effect(
    "sends the number of the newest reply a rewind leaves in the conversation, and null when it leaves none",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* create();
          const { next } = yield* watch();
          yield* next;
          const first = yield* run(kit, 1, text("one", usage(30_000)));
          expect(yield* next).toStrictEqual(line(30_000));
          const second = yield* run(kit, 2, text("two", usage(64_000)));
          expect(yield* next).toStrictEqual(line(64_000));
          yield* rewindBefore(S1, second);
          expect(yield* next).toStrictEqual(line(30_000));
          yield* rewindBefore(S1, first);
          expect(yield* next).toBeNull();
        }),
      ),
  );

  it.effect(
    "follows the session's current model: its window and the line, with no new reply, and no ring numbers for a window the provider does not list",
    () =>
      withKernel(
        (kit) =>
          Effect.gen(function* () {
            yield* create();
            const { next } = yield* watch();
            yield* next;
            yield* run(kit, 1, text("one", usage(64_000)));
            expect(yield* next).toStrictEqual(line(64_000));
            const big = ModelRef.make({ provider: fable.provider, model: "big" });
            const unknown = ModelRef.make({ provider: fable.provider, model: "unknown" });
            yield* Actions.call(LoopApi.actions["set-model"], { session: S1, model: big });
            expect(yield* next).toStrictEqual(line(64_000, 1_000_000, 750_000));
            yield* Actions.call(LoopApi.actions["set-model"], { session: S1, model: unknown });
            expect(yield* next).toStrictEqual({
              used: 64_000,
              contextWindow: null,
              compactsAbove: null,
            });
          }),
        {
          windows: ({ model }) =>
            model === "big" ? 1_000_000 : model === "unknown" ? null : undefined,
        },
      ),
  );

  it.effect("sends a null window when pico/models/check fails", () =>
    withKernel(
      (kit) =>
        Effect.gen(function* () {
          yield* create();
          yield* run(kit, 1, text("one", usage(64_000)));
          const { next } = yield* watch();
          expect(yield* next).toStrictEqual({
            used: 64_000,
            contextWindow: null,
            compactsAbove: null,
          });
        }),
      { beforeCheck: ActionFailed.failed("no provider") },
    ),
  );

  it.effect("sends no line while pico/compaction is off for the session", () =>
    withKernel(
      (kit) =>
        Effect.gen(function* () {
          yield* create();
          yield* run(kit, 1, text("one", usage(64_000)));
          const { next } = yield* watch();
          expect(yield* next).toStrictEqual({
            used: 64_000,
            contextWindow: 200_000,
            compactsAbove: null,
          });
        }),
      { without: [CompactionApi.name] },
    ),
  );

  it.effect(
    "stays open for a session that does not exist yet and sends an item once it has a reply, and ends without an error when the session is deleted",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          const { next, ended } = yield* watch();
          expect(yield* next).toBeNull();
          yield* create();
          yield* run(kit, 1, text("one", usage(64_000)));
          expect(yield* next).toStrictEqual(line(64_000));
          yield* Actions.call(TranscriptApi.actions.delete, { session: S1 });
          expect(yield* Fiber.await(ended)).toMatchObject({ _tag: "Success" });
        }),
      ),
  );

  it.effect("sends an entry committed while the first item is being made", () => {
    let written = false;
    return withKernel(
      (kit) =>
        Effect.gen(function* () {
          yield* create();
          yield* run(kit, 1, text("one", usage(64_000)));
          const { next } = yield* watch();
          expect(yield* next).toStrictEqual(line(64_000));
          expect(yield* next).toStrictEqual(line(90_000));
        }),
      {
        beforeCheck: Effect.suspend(() => {
          if (written) return Effect.void;
          written = true;
          return Effect.asVoid(
            Actions.call(TranscriptApi.actions.write, {
              session: S1,
              entries: [replied(usage(90_000), 0)([Seq.make(1)])] as never,
            }),
          );
        }),
      },
    );
  });

  it.effect("sends the stream of each session its own numbers", () =>
    withKernel((kit) =>
      Effect.gen(function* () {
        yield* create();
        yield* create(session(0));
        yield* run(kit, 1, text("one", usage(64_000)));
        const [a, b] = [yield* watch(), yield* watch(session(0))];
        expect(yield* a.next).toStrictEqual(line(64_000));
        expect(yield* b.next).toBeNull();
      }),
    ),
  );

  it.effect(
    "sends a reply's number after a failed model result without taking the failure for a reply",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* create();
          yield* run(kit, 1, text("one", usage(64_000)));
          yield* kit.send(2, "message 2");
          yield* kit.answer(failure("nope"));
          yield* untilRunEnds(2);
          const { next } = yield* watch();
          expect(yield* next).toStrictEqual(line(64_000));
        }),
      ),
  );

  it.effect("sends the number of a tool-calling reply too", () =>
    withKernel((kit) =>
      Effect.gen(function* () {
        yield* create();
        const { next } = yield* watch();
        yield* next;
        yield* kit.send(1, "message 1");
        yield* kit.answer(calling("c1", usage(10_000)));
        expect(yield* next).toStrictEqual(line(10_000));
        yield* kit.answer(text("done", usage(12_000)));
        expect(yield* next).toStrictEqual(line(12_000));
      }),
    ),
  );
});

type Spec = (at: ReadonlyArray<Seq>, start?: Seq) => { kind: string; key?: string; data: unknown };

const message =
  (n: number): Spec =>
  () => ({
    kind: "input",
    key: `01KDVDNAZ9GMVY4WD7SY5WWXH${n}`,
    data: { from: "pico/server", text: `message ${n}` },
  });
const replied =
  (sent: Usage, seen: number): Spec =>
  (at) => ({
    kind: "model-result",
    data: {
      _tag: "Reply",
      model: fable,
      content: [{ type: "text", text: "ok" }],
      stop: "end",
      usage: sent,
      seen: at[seen],
    },
  });
const failed =
  (seen: number): Spec =>
  (at) => ({
    kind: "model-result",
    data: {
      _tag: "Error",
      model: fable,
      error: { _tag: "Rejected", message: "no" },
      seen: at[seen],
    },
  });
const compacted =
  (upTo: number): Spec =>
  (at) => ({
    kind: "compaction",
    data: { upTo: at[upTo], summary: "summary" },
  });
// Goes back to before the entry at input, which is the entry at input - 1, or start, the entry before
// the first.
const rewound =
  (input: number): Spec =>
  (at, start) => ({ kind: "rewind", data: { after: input === 0 ? start : at[input - 1] } });

interface Case {
  readonly title: string;
  readonly entries: ReadonlyArray<Spec>;
  readonly item: "none" | "dash" | number;
}

// What a client shows for each transcript: the newest reply of the conversation that the newest
// summary did not outdate, a dash for a summary after every reply, and nothing without a reply.
const cases: ReadonlyArray<Case> = [
  { title: "one reply", entries: [message(1), replied(usage(4_000, 60_000), 0)], item: 64_000 },
  {
    title: "a newer model error after a reply",
    entries: [message(1), replied(usage(64_000), 0), message(2), failed(2)],
    item: 64_000,
  },
  {
    title: "a rewind that hides the newest reply",
    entries: [
      message(1),
      replied(usage(30_000), 0),
      message(2),
      replied(usage(64_000), 2),
      rewound(2),
    ],
    item: 30_000,
  },
  {
    title: "a rewind that hides every reply",
    entries: [message(1), replied(usage(30_000), 0), rewound(0)],
    item: "none",
  },
  {
    title: "a compaction after the reply",
    entries: [message(1), replied(usage(64_000), 0), compacted(1)],
    item: "dash",
  },
  {
    title: "a reply that saw the compaction",
    entries: [
      message(1),
      replied(usage(64_000), 0),
      compacted(1),
      message(2),
      replied(usage(20_000), 3),
    ],
    item: 20_000,
  },
  {
    title: "a reply that began before the compaction and ended after it",
    entries: [
      message(1),
      replied(usage(64_000), 0),
      message(2),
      compacted(1),
      replied(usage(90_000), 2),
    ],
    item: "dash",
  },
  {
    title: "a rewind that hides the compaction",
    entries: [message(1), replied(usage(64_000), 0), compacted(1), rewound(2)],
    item: 64_000,
  },
];

describe("pico/compaction/context on the transcripts the trigger meets", () => {
  for (const { title, entries, item } of cases)
    it.effect(`shows ${title} as the rule of the trigger says`, () =>
      withKernel(() =>
        Effect.gen(function* () {
          yield* create();
          const at: Array<Seq> = [];
          const start = (yield* Actions.call(TranscriptApi.actions.read, { session: S1, limit: 1 }))
            .entries[0]?.seq;
          if (start === undefined) return yield* Effect.die("the session has no entry");
          for (const spec of entries) {
            const written = yield* Actions.call(TranscriptApi.actions.write, {
              session: S1,
              entries: [spec(at, start)] as never,
            });
            if (written._tag !== "Written") return yield* Effect.die(written);
            at.push(...written.seqs);
          }
          const { next } = yield* watch();
          const shown = yield* next;
          const used = typeof item === "number" ? item : null;
          expect(shown === null ? "none" : (shown.used ?? "dash")).toStrictEqual(
            item === "none" ? "none" : (used ?? "dash"),
          );
        }),
      ),
    );

  for (const [title, due, prepare] of [
    ["a reply above the line", true, (kit: Kit) => run(kit, 1, text("one", usage(160_000)))],
    [
      "an above-the-line reply that a rewind hid, under an older one below it",
      false,
      (kit: Kit) =>
        Effect.gen(function* () {
          yield* run(kit, 1, text("one", usage(30_000)));
          const second = yield* run(kit, 2, text("two", usage(160_000)));
          yield* rewindBefore(S1, second);
        }),
    ],
    [
      "an above-the-line reply that a compaction came after",
      false,
      (kit: Kit) =>
        Effect.gen(function* () {
          yield* run(kit, 1, text("one", usage(160_000)));
          const compacting = yield* Effect.forkChild(compact());
          yield* kit.answer(text("SUMMARY-1"));
          yield* Fiber.join(compacting);
        }),
    ],
  ] as const)
    it.effect(
      `shows ${title} as pico/compaction treats it: above its line exactly when pico compacts`,
      () =>
        withKernel((kit) =>
          Effect.gen(function* () {
            yield* create();
            yield* prepare(kit);
            const { next } = yield* watch();
            const shown = yield* next;
            expect(
              shown !== null &&
                shown.used !== null &&
                shown.used > (shown.compactsAbove ?? Infinity),
            ).toBe(due);
            const before = kit.seen.filter(isSummaryRequest).length;
            yield* kit.send(3, "message 3");
            yield* kit.next;
            yield* settle;
            expect(kit.seen.filter(isSummaryRequest).length - before).toBe(due ? 1 : 0);
          }),
        ),
    );

  it.effect(
    "takes a rewind for nothing when pico/rewind is off for the session, as its request does",
    () =>
      withKernel(
        (kit) =>
          Effect.gen(function* () {
            yield* create();
            yield* run(kit, 1, text("one", usage(30_000)));
            const second = yield* run(kit, 2, text("two", usage(64_000)));
            const {
              entries: [before],
            } = yield* Actions.call(TranscriptApi.actions.read, {
              session: S1,
              before: second,
              order: "desc",
              limit: 1,
            });
            yield* Actions.call(TranscriptApi.actions.write, {
              session: S1,
              entries: [{ kind: "rewind", data: { after: before?.seq ?? 0 } }],
            });
            const { next } = yield* watch();
            expect(yield* next).toMatchObject({ used: 64_000 });
          }),
        { without: [RewindApi.name] },
      ),
  );
});

describe("pico/compaction/context on a long session", () => {
  it.effect(
    "reads the entries of a few kinds, one at a time, and nothing for entries it does not show",
    () => {
      const reads: Array<typeof TranscriptApi.actions.read.input.Type> = [];
      const filler = Array.from({ length: 100 }, () => ({
        kind: "tool-result",
        data: { call: "c", failed: false, text: "x" },
      }));
      const pile = Effect.forEach(
        Array.from({ length: 30 }),
        () => Actions.call(TranscriptApi.actions.write, { session: S1, entries: filler as never }),
        { discard: true },
      );
      return withKernel(
        (kit) =>
          Effect.gen(function* () {
            yield* create();
            yield* run(kit, 1, text("one", usage(64_000)));
            yield* pile;
            const { next } = yield* watch();
            expect(yield* next).toStrictEqual(line(64_000));
            const first = reads.splice(0);
            expect(first.every(({ where, limit }) => where !== undefined || limit === 1)).toBe(
              true,
            );
            expect(
              first
                .filter(({ where }) => where !== undefined && where.values[0] !== "rewind")
                .map(({ limit }) => limit),
            ).toStrictEqual([1, 1]);
            yield* pile;
            yield* settle;
            expect(reads).toStrictEqual([]);
            yield* Actions.call(TranscriptApi.actions.write, {
              session: S1,
              entries: [replied(usage(70_000), 0)([Seq.make(1)])] as never,
            });
            expect(yield* next).toStrictEqual(line(70_000));
            expect(reads.length).toBeLessThanOrEqual(first.length);
          }),
        { onRead: (input) => reads.push(input) },
      );
    },
  );
});

describe("pico/compaction/context under rewinds that hide a lot", () => {
  const hiddenPairs = 300;
  const rewinds: ReadonlyArray<readonly [string, ReadonlyArray<number>]> = [
    ["one rewind", [0]],
    ["a rewind inside another", [100, 0]],
    ["two rewinds to the same place", [0, 0]],
  ];

  for (const [title, shape] of rewinds)
    it.effect(`reads a hidden range once, whatever it holds: ${title}`, () => {
      const reads: Array<typeof TranscriptApi.actions.read.input.Type> = [];
      return withKernel(
        () =>
          Effect.gen(function* () {
            yield* create();
            const write = (entries: ReadonlyArray<unknown>) =>
              Actions.call(TranscriptApi.actions.write, { session: S1, entries: entries as never });
            const base = yield* write([message(1)([]), replied(usage(30_000), 0)([Seq.make(0)])]);
            if (base._tag !== "Written") return yield* Effect.die(base);
            const first = base.seqs[0] as Seq;
            const pairs = yield* write(
              Array.from({ length: hiddenPairs }, (_, n) => [
                message(n + 2)([]),
                replied(usage(64_000), 0)([first]),
                compacted(0)([first]),
              ]).flat(),
            );
            if (pairs._tag !== "Written") return yield* Effect.die(pairs);
            const marks = shape.map(
              (offset) => (offset === 0 ? base.seqs[1] : pairs.seqs[offset * 3 - 1]) as Seq,
            );
            for (const after of marks) {
              const done = yield* write([{ kind: "rewind", data: { after } }]);
              if (done._tag !== "Written") return yield* Effect.die(done);
            }
            const { next } = yield* watch();
            expect(yield* next).toStrictEqual(line(30_000));
            expect(reads).toHaveLength(7);
          }),
        { onRead: (input) => reads.push(input) },
      );
    });
});
