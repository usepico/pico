import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { tempDir } from "@usepico/kernel/testing";
import { InputId, LoopApi } from "@usepico/loop/api";
import { runEnds, until } from "@usepico/loop/testing";
import { fable, reply, text } from "@usepico/models/testing";
import { Seq } from "@usepico/transcript/api";
import { hiddenFrom, rangesOf, versionsOf, visibilityOf } from "./api.ts";
import {
  create,
  messages,
  newest,
  readAll,
  rewindAfter,
  rewindTo,
  S1,
  S8,
  said,
  user,
  withSession,
} from "../test/rewind.ts";

const filesLine =
  "The conversation went back to an earlier point. Files are not restored with it, so they may have changed in another version of the conversation.";
const takenBack =
  "This work started in a part of the conversation that the user took back, so its start is not shown above.";

const rewindId = (nth: number) => InputId.make(`01KDVDNAZ9GMVY4WD7SY5WWXR${nth}`);
const noticeId = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXN1");

const notice = (start: Seq) =>
  Actions.call(LoopApi.actions.notify, { session: S1, id: noticeId, text: "14 PASSED", start });

const lastText = (request: ReturnType<typeof messages>[number]) => {
  const [part] = request.at(-1)?.parts ?? [];
  return part?.type === "text" ? part.text : undefined;
};

describe("going back to a version that an earlier rewind took back", () => {
  it.effect(
    "sends the line that ends at the chosen place: version 1 and a new message, then version 2 and a new message",
    () =>
      Effect.gen(function* () {
        const { value, seen } = yield* withSession(({ turn }) =>
          Effect.gen(function* () {
            yield* create;
            yield* turn(1, "A");
            const b = yield* turn(2, "B");
            const endOne = yield* newest();
            yield* rewindTo(b);
            yield* turn(3, "B2");
            const endTwo = yield* newest();
            yield* rewindAfter(endOne, rewindId(1));
            yield* turn(4, "D");
            yield* turn(5, "F");
            yield* rewindAfter(endTwo, rewindId(2));
            yield* turn(6, "E");
            return { entries: yield* readAll(S1) };
          }),
        );
        expect(messages(seen).slice(2)).toStrictEqual([
          [user("A"), said("a"), user("B2")],
          [user("A"), said("a"), user("B"), said("b"), user(`${filesLine}\nD`)],
          [
            user("A"),
            said("a"),
            user("B"),
            said("b"),
            user(`${filesLine}\nD`),
            said("d"),
            user("F"),
          ],
          [user("A"), said("a"), user("B2"), said("b2"), user(`${filesLine}\nE`)],
        ]);
        expect(value.entries.filter(({ kind }) => kind === "rewind")).toHaveLength(3);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says that files may have changed once before the first input after a return, and not for a plain edit, an edit of the message while the older version is the conversation, or a rewind to the end of the line",
    () =>
      Effect.gen(function* () {
        const { seen } = yield* withSession(({ turn }) =>
          Effect.gen(function* () {
            yield* create;
            yield* turn(1, "A");
            const b = yield* turn(2, "B");
            const endOne = yield* newest();
            yield* rewindTo(b);
            const b2 = yield* turn(3, "B2");
            yield* rewindAfter(endOne, rewindId(1));
            yield* rewindTo(b2);
            yield* turn(4, "B3");
            yield* rewindAfter(yield* newest(), rewindId(2));
            yield* turn(5, "G");
          }),
        );
        expect(messages(seen)).toStrictEqual([
          [user("A")],
          [user("A"), said("a"), user("B")],
          [user("A"), said("a"), user("B2")],
          [user("A"), said("a"), user("B3")],
          [user("A"), said("a"), user("B3"), said("b3"), user("G")],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("lets the session's first message be edited: the request holds only the new one", () =>
    Effect.gen(function* () {
      const { seen } = yield* withSession(({ turn }) =>
        Effect.gen(function* () {
          yield* create;
          const a = yield* turn(1, "A");
          yield* rewindTo(a);
          yield* turn(2, "A2");
        }),
      );
      expect(messages(seen).at(-1)).toStrictEqual([user("A2")]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "sends a job report once with the line about its start when the job began in version 1 and version 2 is the conversation, and once without it after a return to version 1, which starts no run, also after pico restarts",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const first = yield* withSession(
          ({ turn, next }) =>
            Effect.gen(function* () {
              yield* create;
              yield* turn(1, "A");
              const b = yield* turn(2, "B");
              const start = yield* newest();
              yield* rewindTo(b);
              yield* turn(3, "B2");
              yield* notice(start);
              yield* reply(yield* next, text("noted"));
              yield* until(S1, runEnds(4));
              yield* rewindAfter(start, rewindId(1));
              return { entries: yield* readAll(S1) };
            }),
          { dir },
        );
        expect(messages(first.seen).at(-1)).toStrictEqual([
          user("A"),
          said("a"),
          user("B2"),
          said("b2"),
          user(`[from test/ui]\n${takenBack}\n14 PASSED`),
        ]);
        expect(first.value.entries.at(-1)?.kind).toBe("rewind");
        const second = yield* withSession(
          ({ turn }) =>
            Effect.gen(function* () {
              const before = yield* readAll(S1);
              yield* Effect.repeat(Effect.yieldNow, { times: 300 });
              expect(yield* readAll(S1)).toStrictEqual(before);
              yield* turn(4, "D");
            }),
          { dir },
        );
        expect(first.seen).toHaveLength(4);
        expect(messages(second.seen)).toStrictEqual([
          [
            user("A"),
            said("a"),
            user("B"),
            said("b"),
            user("[from test/ui]\n14 PASSED"),
            user(`${filesLine}\nD`),
          ],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "puts the files line before a job report that is the first input after a return, ahead of the line about the report's start",
    () =>
      Effect.gen(function* () {
        const { seen } = yield* withSession(({ turn, next }) =>
          Effect.gen(function* () {
            yield* create;
            yield* turn(1, "A");
            const b = yield* turn(2, "B");
            const endOne = yield* newest();
            yield* rewindTo(b);
            const b2 = yield* turn(3, "B2");
            yield* rewindAfter(endOne, rewindId(1));
            yield* notice(b2);
            yield* reply(yield* next, text("noted"));
            yield* until(S1, runEnds(4));
          }),
        );
        expect(messages(seen).at(-1)).toStrictEqual([
          user("A"),
          said("a"),
          user("B"),
          said("b"),
          user(`[from test/ui]\n${filesLine}\n${takenBack}\n14 PASSED`),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "works on two sessions whose entries interleave: each goes back to its version 1 and edits its first message",
    () =>
      Effect.gen(function* () {
        const { seen } = yield* withSession(({ turn, next }) =>
          Effect.gen(function* () {
            yield* create;
            yield* Actions.call(LoopApi.actions.create, { id: S8, cwd: "/tmp/w", model: fable });
            const other = (nth: number, words: string) =>
              Effect.gen(function* () {
                const sent = yield* Actions.call(LoopApi.actions.send, {
                  session: S8,
                  id: InputId.make(`01KDVDNAZ9GMVY4WD7SY5WWXS${nth}`),
                  text: words,
                });
                if (sent._tag === "NoSession") return yield* Effect.die("no session S8");
                yield* reply(yield* next, text(words.toLowerCase()));
                yield* until(S8, runEnds(nth));
                return sent.seq;
              });
            yield* turn(1, "A");
            const x = yield* other(1, "X");
            const b = yield* turn(2, "B");
            yield* other(2, "Y");
            const endOne = yield* newest();
            yield* rewindTo(b);
            yield* turn(3, "B2");
            yield* rewindTo(x, S8);
            yield* other(3, "X2");
            yield* rewindAfter(endOne, rewindId(1));
            yield* turn(4, "D");
          }),
        );
        const requests = messages(seen);
        expect(requests.find((each) => lastText(each) === `${filesLine}\nD`)).toStrictEqual([
          user("A"),
          said("a"),
          user("B"),
          said("b"),
          user(`${filesLine}\nD`),
        ]);
        expect(requests.find((each) => lastText(each) === "X2")).toStrictEqual([user("X2")]);
      }).pipe(Effect.scoped),
  );
});

const entry = (seq: number, kind: string, data: unknown = {}) => ({
  seq: Seq.make(seq),
  kind,
  data,
});
const message = (seq: number) => entry(seq, "input", { from: "test/ui", text: "m" });
const rewinds = (seq: number, after: number) => entry(seq, "rewind", { after });
const report = (seq: number, start: number) =>
  entry(seq, "input", { from: "acme/jobs", text: "r", notice: true, start });

// 2 A, 4 B and its reply, an edit to B2, then the way back to the end of B and D.
const log = [
  entry(1, "model"),
  message(2),
  entry(3, "run-end"),
  message(4),
  entry(5, "run-end"),
  rewinds(6, 3),
  message(7),
  entry(8, "run-end"),
  rewinds(9, 5),
  message(10),
  entry(11, "run-end"),
];

describe("the line after a return", () => {
  const shown = (end?: number) => {
    const ranges = rangesOf(log, end === undefined ? undefined : Seq.make(end));
    return log
      .filter((each) => each.kind !== "rewind" && visibilityOf(ranges, each) !== "hidden")
      .map(({ seq }) => seq);
  };

  it("holds version 1 of B and not version 2 once the conversation went back to the end of version 1", () => {
    expect(shown()).toStrictEqual([1, 2, 3, 4, 5, 10, 11]);
  });

  it("answers the first seq of the range that holds a seq, and none for a seq outside every range", () => {
    const ranges = rangesOf(log);
    expect([2, 5, 6, 8, 9, 10].map((seq) => hiddenFrom(ranges, seq))).toStrictEqual([
      undefined,
      undefined,
      6,
      6,
      undefined,
      undefined,
    ]);
  });

  it("ends at the place given, and judges what lies past it by the same rule", () => {
    expect(shown(8)).toStrictEqual([1, 2, 3, 7, 8]);
    expect(shown(5)).toStrictEqual([1, 2, 3, 4, 5]);
  });
});

describe("versionsOf", () => {
  it("lists the messages that stand at one point with the newest end below each", () => {
    expect(versionsOf(log, Seq.make(4))).toStrictEqual([
      { input: 4, end: 11 },
      { input: 7, end: 8 },
    ]);
    expect(versionsOf(log, Seq.make(7))).toStrictEqual(versionsOf(log, Seq.make(4)));
    expect(versionsOf(log, Seq.make(10))).toStrictEqual([{ input: 10, end: 11 }]);
    expect(versionsOf(log, Seq.make(2))).toStrictEqual([{ input: 2, end: 11 }]);
  });

  it("ends a version at the entry before the rewind that left it, while it is the only one", () => {
    expect(versionsOf(log.slice(0, 9), Seq.make(4))).toStrictEqual([
      { input: 4, end: 5 },
      { input: 7, end: 8 },
    ]);
  });

  it("keeps a message a version of the one it replaces when a job report and its run landed between the rewind and the message", () => {
    const retried = [
      ...log.slice(0, 6),
      report(7, 5),
      entry(8, "run-start"),
      entry(9, "run-end"),
      message(10),
    ];
    expect(versionsOf(retried, Seq.make(4)).map(({ input }) => input)).toStrictEqual([4, 10]);
  });

  it("is empty for a seq that is no message of the user, such as a job report", () => {
    expect(versionsOf(log, Seq.make(3))).toStrictEqual([]);
    expect(versionsOf([...log, report(12, 5)], Seq.make(12))).toStrictEqual([]);
  });
});
