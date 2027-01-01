import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { InputId, LoopApi } from "@usepico/loop/api";
import { runEnds, until } from "@usepico/loop/testing";
import { reply, text } from "@usepico/models/testing";
import { Seq } from "@usepico/transcript/api";
import { hiddenFrom, rangesOf, visibilityOf } from "./api.ts";
import {
  create,
  messages,
  readAll,
  rewindTo,
  S1,
  said,
  user,
  withSession,
} from "../test/rewind.ts";

const takenBack =
  "This work started in a part of the conversation that the user took back, so its start is not shown above.";

const noticeId = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXN1");

const notice = (start: Seq) =>
  Actions.call(LoopApi.actions.notify, { session: S1, id: noticeId, text: "14 PASSED", start });

const lastSeq = Effect.map(readAll(S1), (entries) => entries.at(-1)?.seq ?? Seq.make(0));

describe("a notice in the requests of a rewound session", () => {
  it.effect("stays once, as it is, when a rewind takes back the notice but not its start", () =>
    Effect.gen(function* () {
      const { value, seen } = yield* withSession(({ turn, next }) =>
        Effect.gen(function* () {
          yield* create;
          yield* turn(1, "A");
          const start = yield* lastSeq;
          const b = yield* turn(2, "B");
          yield* notice(start);
          const held = yield* next;
          yield* reply(held, text("noted"));
          yield* until(S1, runEnds(3));
          yield* rewindTo(b);
          yield* turn(3, "C");
          return { entries: yield* readAll(S1) };
        }),
      );
      expect(messages(seen).at(-1)).toStrictEqual([
        user("A"),
        said("a"),
        user("[from test/ui]\n14 PASSED"),
        user("C"),
      ]);
      expect(value.entries.find(({ key }) => key === noticeId)?.data).not.toMatchObject({
        text: expect.stringContaining("took back"),
      });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "reaches the model with one line after [from ...] when a rewind takes back its start only, leaving the stored entry as written",
    () =>
      Effect.gen(function* () {
        const { value, seen } = yield* withSession(({ turn, next }) =>
          Effect.gen(function* () {
            yield* create;
            yield* turn(1, "A");
            const b = yield* turn(2, "B");
            const start = yield* lastSeq;
            yield* rewindTo(b);
            yield* turn(3, "C");
            yield* notice(start);
            yield* reply(yield* next, text("noted"));
            return { entries: yield* readAll(S1) };
          }),
        );
        expect(messages(seen).at(-1)).toStrictEqual([
          user("A"),
          said("a"),
          user("C"),
          said("c"),
          user(`[from test/ui]\n${takenBack}\n14 PASSED`),
        ]);
        const stored = value.entries.find(({ key }) => key === noticeId);
        expect(stored?.data).toMatchObject({ from: "test/ui", text: "14 PASSED", notice: true });
      }).pipe(Effect.scoped),
  );
});

describe("visibilityOf", () => {
  const ranges = rangesOf([{ seq: Seq.make(20), kind: "rewind", data: { input: 10 } }]);
  const twice = rangesOf([
    { seq: Seq.make(20), kind: "rewind", data: { input: 10 } },
    { seq: Seq.make(30), kind: "rewind", data: { input: 22 } },
  ]);
  const input = (seq: number, data: object) => ({ seq: Seq.make(seq), kind: "input", data });
  const note = (seq: number, start: number) =>
    input(seq, { from: "acme/x", text: "t", notice: true, start: Seq.make(start) });

  it("tells hidden, shown and shown with its start taken back apart", () => {
    expect([
      visibilityOf(ranges, input(12, { from: "test/ui", text: "B" })),
      visibilityOf(ranges, input(5, { from: "test/ui", text: "A" })),
      visibilityOf(ranges, note(12, 5)),
      visibilityOf(ranges, note(12, 11)),
      visibilityOf(ranges, note(25, 11)),
      visibilityOf(ranges, note(25, 5)),
      visibilityOf(ranges, { seq: Seq.make(12), kind: "acme-note", data: { start: 5 } }),
      visibilityOf(ranges, note(12, 0)),
      visibilityOf(twice, note(25, 11)),
    ]).toStrictEqual([
      "hidden",
      "shown",
      "shown",
      "hidden",
      "start-taken-back",
      "shown",
      "hidden",
      "shown",
      "hidden",
    ]);
    expect(hiddenFrom(ranges, Seq.make(11))).toBe(10);
  });
});
