import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { type KernelOptions, type Script, tempDir, withKernel } from "@usepico/kernel/testing";
import { ActionFailed, Actions, Hooks, KernelApi } from "@usepico/kernel-api";
import { conversationUi } from "@usepico/conversation-ui";
import { ConversationUiApi } from "@usepico/conversation-ui/api";
import { transcript } from "@usepico/transcript";
import { Seq, SessionId, TranscriptApi } from "@usepico/transcript/api";
import ui from "@usepico/ui";
import { s1, s1Entries } from "@usepico/conversation-ui/testing";

const { details, gone, outline } = ConversationUiApi.actions;
const s2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T2");

type NewEntry = (typeof s1Entries)[number];

const withPlugins = <A>(script: Script<A>, options: Pick<KernelOptions, "handlers"> = {}) =>
  Effect.flatMap(tempDir, (dir) =>
    withKernel(
      [
        ["transcript", transcript],
        ["ui", ui],
        ["conversation-ui", conversationUi],
      ],
      script,
      { ...options, dir, user: `${dir}/user`, homedir: `${dir}/home` },
    ),
  ).pipe(Effect.scoped);

const created = (id: SessionId) => Actions.call(TranscriptApi.actions.create, { id, cwd: "/tmp" });

const written = (session: SessionId, entries: ReadonlyArray<NewEntry>) =>
  Actions.call(TranscriptApi.actions.write, {
    session,
    entries: Schema.decodeUnknownSync(TranscriptApi.actions.write.input.fields.entries)(entries),
  }).pipe(
    Effect.flatMap((answer) =>
      answer._tag === "Written" ? Effect.succeed(answer.seqs) : Effect.die(answer),
    ),
  );

const notes = (count: number, from = 0): ReadonlyArray<NewEntry> =>
  Array.from({ length: count }, (_, n) => ({ kind: "acme/note", data: from + n }));

const seqsOf = (items: ReadonlyArray<ReadonlyArray<{ readonly seq: Seq }>>) =>
  items.flat().map(({ seq }) => seq);

// The texts the outline leaves out that a value holds anywhere.
const textsIn = (value: unknown) => {
  const json = JSON.stringify(value);
  return leftOut.filter((text) => json.includes(text));
};

const leftOut = [
  "THINK-4",
  "INPUT-4",
  "INPUT-6",
  "INPUT-14",
  "NATIVE-4",
  "OUT-5",
  "OUTPUT-5",
  "OUT-7",
  "OUT-15",
];

describe("pico/conversation-ui/outline", () => {
  it.effect(
    "sends each entry once in seq order without the thinking texts, tool inputs, tool results and native, and an entry of any other kind as pico/transcript/read answers it",
    () =>
      withPlugins(
        Effect.gen(function* () {
          yield* created(s1);
          yield* written(s1, s1Entries);
          const items = yield* Stream.runCollect(
            Stream.take(yield* Actions.subscribe(outline, { session: s1 }), 1),
          );
          const { entries } = yield* Actions.call(TranscriptApi.actions.read, { session: s1 });
          expect(textsIn(entries)).toStrictEqual(leftOut);
          const sent = items.flat();
          const shortened = [4, 5, 6, 7, 8, 14, 15, 16];
          expect(sent.map(({ seq }) => seq)).toStrictEqual(entries.map(({ seq }) => seq));
          expect(sent.filter(({ seq }) => !shortened.includes(seq))).toStrictEqual(
            entries.filter(({ seq }) => !shortened.includes(seq)),
          );
          expect(
            sent.filter(({ seq }) => shortened.includes(seq)).map(({ data }) => data),
          ).toStrictEqual([
            {
              _tag: "Reply",
              content: [{ type: "thinking" }, { type: "call", id: "c1", name: "bash" }],
            },
            { call: "c1", failed: false },
            { _tag: "Reply", content: [{ type: "call", id: "c2", name: "read" }] },
            { call: "c2", failed: true },
            { _tag: "Reply", content: [{ type: "text", text: "done one" }] },
            {
              _tag: "Reply",
              content: [{ type: "thinking" }, { type: "call", id: "c3", name: "bash" }],
            },
            { call: "c3", failed: false },
            { _tag: "Reply", content: [{ type: "text", text: "done two" }] },
          ]);
          expect(textsIn(sent)).toStrictEqual([]);
        }),
      ),
  );

  it.effect(
    "sends a notice with text after its first line as its sender and first line only, with its images, and every other input whole",
    () =>
      withPlugins(
        Effect.gen(function* () {
          const report = '"Run the slow test suite" failed (pico/shell, job 7)';
          const body = "FAILED-LINE-1\nFAILED-LINE-2";
          const image = {
            session: s1,
            hash: "b".repeat(64),
            mime: "image/png",
            width: 40,
            height: 20,
          };
          const inputs = [
            { from: "pico/jobs", text: `\n  ${report}\n${body}`, notice: true },
            { from: "pico/jobs", text: `${report}\n`, notice: true },
            { from: "acme/watch", text: "build 7 is green", notice: true },
            { from: "pico/jobs", text: "  \n", notice: true },
            { from: "pico/server", text: `${report}\n${body}` },
            { from: "acme/watch", text: `${report}\n${body}`, images: [image], notice: true },
          ];
          yield* created(s1);
          yield* written(
            s1,
            inputs.map((data) => ({ kind: "input", data })),
          );
          const [first] = yield* Stream.runCollect(
            Stream.take(yield* Actions.subscribe(outline, { session: s1 }), 1),
          );
          const { entries } = yield* Actions.call(TranscriptApi.actions.read, { session: s1 });
          expect(first?.map(({ data }) => data)).toStrictEqual([
            { from: "pico/jobs", notice: true, firstLine: `  ${report}` },
            ...inputs.slice(1, 5),
            { from: "acme/watch", notice: true, firstLine: report, images: [image] },
          ]);
          const [sent] = first ?? [];
          expect(sent?.seq).toBe(entries[0]?.seq);

          const answer = yield* Actions.call(details, {
            session: s1,
            seqs: yield* Effect.orDie(
              Schema.decodeUnknownEffect(details.input.fields.seqs)([entries[0]?.seq]),
            ),
          });
          expect(answer).toStrictEqual([entries[0]]);
        }),
      ),
  );

  it.effect("sends the images of a reply that has some, still without its tool inputs", () =>
    withPlugins(
      Effect.gen(function* () {
        const images = [
          {
            path: "/tmp/shot.png",
            session: s1,
            hash: "a".repeat(64),
            mime: "image/png",
            width: 40,
            height: 20,
          },
        ];
        const text = { type: "text", text: "![](/tmp/shot.png)" };
        const call = { type: "call", id: "c1", name: "bash" };
        yield* created(s1);
        yield* written(s1, [
          {
            kind: "model-result",
            data: {
              _tag: "Reply",
              model: { provider: "anthropic", model: "claude-fable-5" },
              content: [text, { ...call, input: { command: "ls" } }],
              stop: "end",
              usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
              seen: 1,
              images,
            },
          },
        ]);
        const items = yield* Stream.runCollect(
          Stream.take(yield* Actions.subscribe(outline, { session: s1 }), 1),
        );
        expect(items.flat().map(({ data }) => data)).toStrictEqual([
          { _tag: "Reply", content: [text, call], images },
        ]);
      }),
    ),
  );

  it.effect(
    "sends a model error and data the schemas of pico/loop reject as they are in the transcript",
    () =>
      withPlugins(
        Effect.gen(function* () {
          const model = { provider: "anthropic", model: "claude-fable-5" };
          const kept: ReadonlyArray<NewEntry> = [
            {
              kind: "model-result",
              data: {
                _tag: "Error",
                model,
                error: { _tag: "Overflow", message: "too long" },
                seen: 1,
              },
            },
            { kind: "model-result", data: { _tag: "Reply", content: "text", native: 1 } },
            { kind: "tool-result", data: { call: 3, text: "kept" } },
          ];
          yield* created(s1);
          yield* written(s1, kept);
          const items = yield* Stream.runCollect(
            Stream.take(yield* Actions.subscribe(outline, { session: s1 }), 1),
          );
          expect(items.flat().map(({ kind, data }) => ({ kind, data }))).toStrictEqual(kept);
        }),
      ),
  );

  it.effect(
    "sends a long session in few items, each entry once also when entries are committed meanwhile, and one empty item for a session with no entries",
    () =>
      withPlugins(
        Effect.gen(function* () {
          yield* created(s1);
          yield* created(s2);
          const stored = [
            ...(yield* written(s1, notes(1_000))),
            ...(yield* written(s2, notes(3)).pipe(Effect.as([]))),
            ...(yield* written(s1, notes(1_500, 1_000))),
          ];
          const long = yield* Actions.subscribe(outline, { session: s1 });
          const later = yield* written(s1, notes(1_013, 2_500));
          const items: Array<ReadonlyArray<{ readonly seq: Seq }>> = [];
          yield* Effect.forkScoped(
            Stream.runForEach(long, (item) => Effect.sync(() => items.push(item))),
          );
          while (items.at(-1)?.at(-1)?.seq !== later.at(-1)) yield* Effect.yieldNow;
          // Long enough for an entry that is sent twice to arrive.
          for (let n = 0; n < 5_000; n++) yield* Effect.yieldNow;
          expect(seqsOf(items)).toStrictEqual([...stored, ...later]);
          expect(
            items.filter((item) => stored.some((seq) => seq === item[0]?.seq)).length,
          ).toBeLessThanOrEqual(3);

          yield* created(SessionId.make("01KDVDNA006WS0A7AS7VS1T4T3"));
          const empty = yield* Actions.subscribe(outline, {
            session: SessionId.make("01KDVDNA006WS0A7AS7VS1T4T3"),
          });
          expect(yield* Stream.runCollect(Stream.take(empty, 1))).toStrictEqual([[]]);
        }),
      ),
  );

  it.effect(
    "sends an entry committed later on the same subscription, those committed while an item was on its way together, and ends when the session is deleted",
    () =>
      withPlugins(
        Effect.gen(function* () {
          yield* created(s1);
          yield* written(s1, s1Entries);
          const items = yield* Queue.bounded<ReadonlyArray<{ readonly seq: Seq }>>(1);
          const reading = yield* Actions.subscribe(outline, { session: s1 }).pipe(
            Effect.flatMap(Stream.runForEach((item) => Queue.offer(items, item))),
            Effect.scoped,
            Effect.forkChild,
          );
          expect(seqsOf([yield* Queue.take(items)])).toHaveLength(17);
          const [result] = s1Entries.slice(4);
          if (result === undefined) throw new Error("no entry 5");
          const [seq] = yield* written(s1, [result]);
          expect(yield* Queue.take(items)).toMatchObject([
            { seq, data: { call: "c1", failed: false } },
          ]);

          const burst = yield* written(s1, notes(60));
          const got: Array<ReadonlyArray<{ readonly seq: Seq }>> = [];
          while (seqsOf(got).at(-1) !== burst.at(-1)) {
            for (let n = 0; n < 500; n++) yield* Effect.yieldNow;
            got.push(yield* Queue.take(items));
          }
          expect(seqsOf(got)).toStrictEqual(burst);
          expect(got.length).toBeLessThan(10);

          yield* Actions.call(TranscriptApi.actions.delete, { session: s1 });
          yield* Fiber.join(reading);
        }),
      ),
  );

  it.effect(
    "sends none of the entries committed up to the seq it is given when the session has not reached it yet",
    () =>
      withPlugins(
        Effect.gen(function* () {
          yield* created(s1);
          const stored = yield* written(s1, notes(3));
          const after = Seq.make((stored.at(-1) ?? 0) + 5);
          const items: Array<ReadonlyArray<{ readonly seq: Seq }>> = [];
          yield* Actions.subscribe(outline, { session: s1, after }).pipe(
            Effect.flatMap(Stream.runForEach((item) => Effect.sync(() => items.push(item)))),
            Effect.scoped,
            Effect.forkChild,
          );
          while (items.length === 0) yield* Effect.yieldNow;
          const later = yield* written(s1, notes(8));
          while (seqsOf(items).at(-1) !== later.at(-1)) yield* Effect.yieldNow;
          expect(seqsOf(items)).toStrictEqual(later.filter((seq) => seq > after));
        }),
      ),
  );

  it.effect(
    "sends only the entries after the seq it is given, then those committed later, and one empty item when there are none after it",
    () =>
      withPlugins(
        Effect.gen(function* () {
          yield* created(s1);
          const seqs = yield* written(s1, notes(5));
          const after = seqs[2];
          const newest = seqs[4];
          if (after === undefined || newest === undefined) throw new Error("no fifth entry");
          const items = yield* Queue.unbounded<ReadonlyArray<{ readonly seq: Seq }>>();
          yield* Actions.subscribe(outline, { session: s1, after }).pipe(
            Effect.flatMap(Stream.runForEach((item) => Queue.offer(items, item))),
            Effect.scoped,
            Effect.forkChild,
          );
          expect(seqsOf([yield* Queue.take(items)])).toStrictEqual(seqs.slice(3));
          const later = yield* written(s1, notes(1));
          expect(seqsOf([yield* Queue.take(items)])).toStrictEqual(later);

          const upToDate = yield* Actions.subscribe(outline, {
            session: s1,
            after: later[0] ?? newest,
          });
          expect(yield* Stream.runCollect(Stream.take(upToDate, 1))).toStrictEqual([[]]);
        }),
      ),
  );

  it.effect("ends without an item for a session that does not exist", () =>
    withPlugins(
      Effect.gen(function* () {
        const items = yield* Actions.subscribe(outline, { session: s2 });
        expect(yield* Stream.runCollect(items)).toStrictEqual([]);
      }),
    ),
  );

  it.effect("fails with the failure of pico/transcript/follow for a session that exists", () =>
    withPlugins(
      Effect.gen(function* () {
        yield* created(s1);
        const failed = yield* Actions.subscribe(outline, { session: s1 }).pipe(
          Effect.asVoid,
          Effect.flip,
          Effect.orDie,
        );
        expect(failed.message).toContain("pico/transcript/follow did not run");
      }),
      {
        handlers: Hooks.on(
          KernelApi.hooks["action-call"],
          (value) =>
            value.call.action === TranscriptApi.actions.follow.name
              ? Effect.fail(ActionFailed.failed("refused"))
              : Effect.succeed(value),
          { stage: "init" },
        ),
      },
    ),
  );
});

describe("pico/conversation-ui/gone", () => {
  it.effect(
    "sends the given sessions that do not exist first, then each given one as it is deleted, once, and none for the delete of a session it was not given",
    () =>
      withPlugins(
        Effect.gen(function* () {
          const [never, kept] = [
            SessionId.make("01KDVDNA006WS0A7AS7VS1T4T3"),
            SessionId.make("01KDVDNA006WS0A7AS7VS1T4T4"),
          ];
          const remove = (session: SessionId) =>
            Actions.call(TranscriptApi.actions.delete, { session });
          for (const id of [s1, s2, kept]) yield* created(id);
          yield* remove(s1);
          const arrays = yield* Queue.unbounded<ReadonlyArray<SessionId>>();
          yield* Actions.subscribe(gone, { sessions: [s1, s2, never] }).pipe(
            Effect.flatMap(Stream.runForEach((ids) => Queue.offer(arrays, ids))),
            Effect.scoped,
            Effect.forkChild,
          );
          expect(yield* Queue.take(arrays)).toStrictEqual([s1, never]);
          yield* remove(kept);
          yield* remove(s2);
          expect(yield* Queue.take(arrays)).toStrictEqual([s2]);
        }),
      ),
  );
});

describe("pico/conversation-ui/details", () => {
  it.effect(
    "answers exactly the entries asked for, in seq order and in full but for native, and leaves out a seq of another session",
    () =>
      withPlugins(
        Effect.gen(function* () {
          yield* created(s1);
          yield* created(s2);
          yield* written(s1, s1Entries);
          const [other] = yield* written(s2, notes(1));
          if (other === undefined) throw new Error("no entry of the other session");
          const { entries } = yield* Actions.call(TranscriptApi.actions.read, { session: s1 });
          const seqs = (...all: ReadonlyArray<number>) =>
            Schema.decodeUnknownSync(details.input.fields.seqs)(all);

          const answer = yield* Actions.call(details, { session: s1, seqs: seqs(5, 4) });
          const [fourth, fifth] = entries.slice(3);
          expect(answer[1]).toStrictEqual(fifth);
          expect(fourth).toStrictEqual({
            ...answer[0],
            data: { ...(answer[0]?.data as object), native: { x: "NATIVE-4" } },
          });
          expect(answer).toHaveLength(2);
          expect(answer[0]?.data).not.toHaveProperty("native");

          const some = yield* Actions.call(details, {
            session: s1,
            seqs: seqs(other, 15, 0, 9, 9_999),
          });
          expect(some).toStrictEqual([entries[8], entries[14]]);
        }),
      ),
  );

  it.effect("refuses a request that names no seq as invalid input", () =>
    withPlugins(
      Effect.gen(function* () {
        const input = { session: s1, seqs: [] };
        const refused = yield* Effect.flip(Actions.call(details, input as never)).pipe(
          Effect.orDie,
        );
        expect(refused.message).toMatch(/^invalid input/iu);
      }),
    ),
  );
});
