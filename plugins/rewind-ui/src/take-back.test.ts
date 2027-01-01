import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { runEnds, until } from "@usepico/loop/testing";
import { reply, text } from "@usepico/models/testing";
import { Seq } from "@usepico/transcript/api";
import {
  create,
  readAll,
  rewindId,
  S1,
  takeBack,
  takeBackAfter,
  withSession,
} from "../test/take-back.ts";

const kindsOf = (entries: ReadonlyArray<{ readonly kind: string }>) =>
  entries.map(({ kind }) => kind).filter((kind) => kind === "rewind" || kind === "run-end");

describe("pico/rewind-ui/take-back", () => {
  it.effect(
    "ends the open run Interrupted and writes one rewind entry before it answers TakenBack",
    () =>
      Effect.gen(function* () {
        const { value } = yield* withSession(({ turn, send, next }) =>
          Effect.gen(function* () {
            yield* create;
            yield* turn(1, "A");
            const b = yield* send(2, "B");
            yield* next;
            const answer = yield* takeBack(b);
            return { b, answer, entries: yield* readAll(S1) };
          }),
        );
        expect(value.answer).toStrictEqual({ _tag: "TakenBack" });
        const ends = value.entries.filter(({ kind }) => kind === "run-end");
        expect(ends.map(({ data }) => data)).toStrictEqual([
          expect.objectContaining({ _tag: "Done" }),
          expect.objectContaining({ _tag: "Interrupted" }),
        ]);
        const a = value.entries.findLast(({ seq, kind }) => seq < value.b && kind !== "run-start");
        expect(value.entries.filter(({ kind }) => kind === "rewind")).toMatchObject([
          { key: `rewind:${rewindId}`, data: { after: a?.seq } },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers NotAPlace for a seq past the session's end and the middle of a reply, and NoSession for an unknown session, writing nothing",
    () =>
      Effect.gen(function* () {
        const { value } = yield* withSession(({ turn }) =>
          Effect.gen(function* () {
            yield* create;
            yield* turn(1, "A");
            const before = yield* readAll(S1);
            const runStart = before.find(({ kind }) => kind === "run-start");
            return {
              none: yield* takeBackAfter(Seq.make(999)),
              middle: yield* takeBackAfter(runStart?.seq ?? Seq.make(0)),
              gone: yield* takeBackAfter(
                Seq.make(1),
                rewindId,
                "01KDVDNA006WS0A7AS7VS1T4T9" as never,
              ),
              same: before.length === (yield* readAll(S1)).length,
            };
          }),
        );
        expect(value).toStrictEqual({
          none: { _tag: "NotAPlace" },
          middle: { _tag: "NotAPlace" },
          gone: { _tag: "NoSession" },
          same: true,
        });
      }).pipe(Effect.scoped),
  );

  it.effect("answers NotAPlace for a bad place without ending the open run", () =>
    Effect.gen(function* () {
      const { value } = yield* withSession(({ turn, send, next, interrupts }) =>
        Effect.gen(function* () {
          yield* create;
          yield* turn(1, "A");
          const b = yield* send(2, "B");
          const held = yield* next;
          const beyond = yield* takeBackAfter(Seq.make(b + 100));
          const middle = yield* takeBackAfter((yield* readAll(S1)).at(-1)?.seq ?? Seq.make(0));
          const open = yield* readAll(S1);
          yield* reply(held, text("b"));
          yield* until(S1, runEnds(2));
          return { beyond, middle, open, began: interrupts.began };
        }),
      );
      expect(value.beyond).toStrictEqual({ _tag: "NotAPlace" });
      expect(value.middle).toStrictEqual({ _tag: "NotAPlace" });
      expect(value.began).toBe(0);
      expect(kindsOf(value.open)).toStrictEqual(["run-end"]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "two take-backs of one message at once interrupt once, and the first interrupt's delay never ends the run of the message sent after the first answer",
    () =>
      Effect.gen(function* () {
        const { value } = yield* withSession(({ turn, send, next, interrupts }) =>
          Effect.gen(function* () {
            yield* create;
            yield* turn(1, "A");
            const b = yield* send(2, "B");
            yield* next;
            interrupts.hold = true;
            let answered = false;
            const both = yield* Effect.forkChild(
              Effect.forEach(
                [0, 1],
                () => Effect.tap(takeBack(b), () => Effect.sync(() => void (answered = true))),
                { concurrency: "unbounded" },
              ),
            );
            const turnClock = Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis"));
            yield* Effect.repeat(turnClock, { until: () => answered, times: 300 });
            const early = answered;
            const openNew = Effect.andThen(send(3, "B2"), next);
            const earlyHeld = early ? yield* openNew : undefined;
            yield* Deferred.succeed(interrupts.release, undefined);
            yield* Fiber.join(both);
            const held = earlyHeld ?? (yield* openNew);
            yield* Effect.repeat(turnClock, { times: 100 });
            const open = yield* readAll(S1);
            yield* reply(held, text("b2"));
            yield* until(S1, runEnds(3));
            return { began: interrupts.began, open };
          }),
        );
        expect(value.began).toBe(1);
        expect(kindsOf(value.open)).toStrictEqual(["run-end", "run-end", "rewind"]);
      }).pipe(Effect.scoped),
  );

  describe("repeated and concurrent calls never end the run of the message sent after the first", () => {
    const afterFirst = (again: (b: Seq) => ReturnType<typeof takeBack>) =>
      Effect.gen(function* () {
        const { value, seen } = yield* withSession(({ turn, send, next }) =>
          Effect.gen(function* () {
            yield* create;
            yield* turn(1, "A");
            const b = yield* send(2, "B");
            yield* next;
            yield* takeBack(b);
            yield* send(3, "B2");
            const held = yield* next;
            const second = yield* again(b);
            const open = yield* readAll(S1);
            yield* reply(held, text("b2"));
            yield* until(S1, runEnds(3));
            return { second, open, entries: yield* readAll(S1), b };
          }),
        );
        return { value, seen };
      });

    it.effect("a retry after the send, with the new run still open, interrupts nothing", () =>
      Effect.gen(function* () {
        const { value } = yield* afterFirst((b) => takeBack(b));
        expect(value.second).toStrictEqual({ _tag: "TakenBack" });
        expect(kindsOf(value.open)).toStrictEqual(["run-end", "run-end", "rewind"]);
        expect(value.entries.at(-1)).toMatchObject({ kind: "run-end", data: { _tag: "Done" } });
        expect(value.entries.filter(({ kind }) => kind === "rewind")).toHaveLength(1);
      }).pipe(Effect.scoped),
    );

    it.effect("a retry after the rewind, with no run open, writes nothing", () =>
      Effect.gen(function* () {
        const { value } = yield* withSession(({ turn, send, next }) =>
          Effect.gen(function* () {
            yield* create;
            yield* turn(1, "A");
            const b = yield* send(2, "B");
            yield* next;
            yield* takeBack(b);
            const before = yield* readAll(S1);
            const again = yield* takeBack(b);
            return { again, same: before.length === (yield* readAll(S1)).length };
          }),
        );
        expect(value).toStrictEqual({ again: { _tag: "TakenBack" }, same: true });
      }).pipe(Effect.scoped),
    );

    it.effect(
      "a retry after an interrupt whose answer was lost finds no run and writes the rewind once",
      () =>
        Effect.gen(function* () {
          const { value } = yield* withSession(({ turn, send, next }) =>
            Effect.gen(function* () {
              yield* create;
              yield* turn(1, "A");
              const b = yield* send(2, "B");
              yield* next;
              yield* Actions.call(LoopApi.actions.interrupt, { session: S1 });
              const answer = yield* takeBack(b);
              return { answer, entries: yield* readAll(S1) };
            }),
          );
          expect(value.answer).toStrictEqual({ _tag: "TakenBack" });
          expect(value.entries.filter(({ kind }) => kind === "rewind")).toHaveLength(1);
        }).pipe(Effect.scoped),
    );

    it.effect(
      "two take-backs of one message at once write one rewind entry, and the runs of the two messages sent after them both go on",
      () =>
        Effect.gen(function* () {
          const { value } = yield* withSession(({ turn, send, next }) =>
            Effect.gen(function* () {
              yield* create;
              yield* turn(1, "A");
              const b = yield* send(2, "B");
              yield* next;
              const answers = yield* Effect.all([takeBack(b), takeBack(b)], {
                concurrency: "unbounded",
              });
              yield* send(3, "B2");
              const held = yield* next;
              yield* send(4, "B3");
              const last = yield* readAll(S1);
              yield* reply(held, text("b2"));
              yield* until(S1, runEnds(3));
              return { answers, last, entries: yield* readAll(S1) };
            }),
          );
          expect(value.answers).toStrictEqual([{ _tag: "TakenBack" }, { _tag: "TakenBack" }]);
          expect(value.entries.filter(({ kind }) => kind === "rewind")).toHaveLength(1);
          expect(
            value.entries.filter(({ kind }) => kind === "run-end").map(({ data }) => data),
          ).toStrictEqual([
            expect.objectContaining({ _tag: "Done" }),
            expect.objectContaining({ _tag: "Interrupted" }),
            expect.objectContaining({ _tag: "Done" }),
          ]);
        }).pipe(Effect.scoped),
    );
  });
});
