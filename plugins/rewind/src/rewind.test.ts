import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { InputId, LoopApi } from "@usepico/loop/api";
import { runEnds, until } from "@usepico/loop/testing";
import { fable, reply, text } from "@usepico/models/testing";
import { transcript } from "@usepico/transcript";
import { Seq, TranscriptApi } from "@usepico/transcript/api";
import {
  create,
  messages,
  newest,
  readAll,
  rewindAfter,
  rewindTo,
  S1,
  S8,
  S9,
  said,
  user,
  withSession,
} from "../test/rewind.ts";

const rewindId = (nth: number) => InputId.make(`01KDVDNAZ9GMVY4WD7SY5WWXR${nth}`);

describe("rewind/to", () => {
  it.effect(
    "writes one rewind entry keyed by its id after the entries of the session and answers Rewound with its seq; each later request leaves out every entry between the place and the rewind",
    () =>
      Effect.gen(function* () {
        const { value, seen } = yield* withSession(({ turn }) =>
          Effect.gen(function* () {
            yield* create;
            yield* turn(1, "A");
            const a = yield* newest();
            yield* turn(2, "B");
            const before = yield* readAll(S1);
            const rewound = yield* rewindAfter(a, rewindId(1));
            const after = yield* readAll(S1);
            yield* turn(3, "C");
            return { a, before, rewound, after };
          }),
        );
        const m = Seq.make((value.before.at(-1)?.seq ?? 0) + 1);
        expect(value.rewound).toStrictEqual({ _tag: "Rewound", seq: m });
        expect(value.after).toStrictEqual([
          ...value.before,
          {
            ...value.before[0],
            seq: m,
            at: value.after.at(-1)?.at,
            kind: "rewind",
            key: `rewind:${rewindId(1)}`,
            data: { after: value.a },
          },
        ]);
        expect(messages(seen).slice(2)).toStrictEqual([[user("A"), said("a"), user("C")]]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers Duplicate for an id it already rewound, whatever its place, writes nothing and leaves the run of the message sent since going on",
    () =>
      Effect.gen(function* () {
        const { value, seen } = yield* withSession(({ turn, send, next }) =>
          Effect.gen(function* () {
            yield* create;
            yield* turn(1, "A");
            const a = yield* newest();
            yield* turn(2, "B");
            const first = yield* rewindAfter(a, rewindId(1));
            yield* send(3, "B2");
            const held = yield* next;
            const before = yield* readAll(S1);
            const again = yield* rewindAfter(a, rewindId(1));
            const elsewhere = yield* rewindAfter(Seq.make(0), rewindId(1));
            const after = yield* readAll(S1);
            yield* reply(held, text("b2"));
            yield* until(S1, runEnds(3));
            return { first, again, elsewhere, before, after };
          }),
        );
        expect(value.first._tag).toBe("Rewound");
        expect(value.again).toStrictEqual({
          _tag: "Duplicate",
          seq: value.first._tag === "Rewound" ? value.first.seq : -1,
        });
        expect(value.elsewhere).toStrictEqual(value.again);
        expect(value.after).toStrictEqual(value.before);
        expect(messages(seen).at(-1)).toStrictEqual([user("A"), said("a"), user("B2")]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers NotAPlace for the middle of a reply, a seq past the session's end and a seq of another session, NoSession for a session that does not exist, and writes nothing",
    () =>
      Effect.gen(function* () {
        const { value } = yield* withSession(({ turn, send }) =>
          Effect.gen(function* () {
            yield* create;
            yield* Actions.call(LoopApi.actions.create, { id: S8, cwd: "/tmp/w", model: fable });
            const [other] = yield* readAll(S8);
            yield* turn(1, "A");
            yield* send(2, "B");
            const before = yield* readAll(S1);
            const runStart = before.find(({ kind }) => kind === "run-start");
            if (runStart === undefined || other === undefined)
              return yield* Effect.die("the sessions have no such entry");
            const answers = [
              yield* rewindAfter(runStart.seq, rewindId(1)),
              yield* rewindAfter(Seq.make(Number.MAX_SAFE_INTEGER), rewindId(2)),
              yield* rewindAfter(other.seq, rewindId(3)),
              yield* rewindAfter(Seq.make(0), rewindId(5)),
              yield* rewindAfter(Seq.make(0), rewindId(4), S9),
            ];
            return { answers, before, after: yield* readAll(S1) };
          }),
        );
        expect(value.answers.map(({ _tag }) => _tag)).toStrictEqual([
          "NotAPlace",
          "NotAPlace",
          "NotAPlace",
          "NotAPlace",
          "NoSession",
        ]);
        expect(value.after).toStrictEqual(value.before);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers Busy for a place before a message while the run is open, and NotAPlace for the session's newest entry, which is then the middle of a reply",
    () =>
      Effect.gen(function* () {
        const { value } = yield* withSession(({ next, send }) =>
          Effect.gen(function* () {
            yield* create;
            const a = yield* send(1, "A");
            yield* next;
            const before = yield* readAll(S1);
            const placeBeforeA = (yield* readAll(S1))[0]?.seq ?? Seq.make(0);
            const last = yield* newest();
            return {
              busy: yield* rewindAfter(placeBeforeA, rewindId(1)),
              middle: yield* rewindAfter(last, rewindId(2)),
              a,
              before,
              after: yield* readAll(S1),
            };
          }),
        );
        expect(value.busy).toStrictEqual({ _tag: "Busy" });
        expect(value.middle).toStrictEqual({ _tag: "NotAPlace" });
        expect(value.after).toStrictEqual(value.before);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "accepts the session's newest entry as a place once its run has ended, and an entry directly before a rewind",
    () =>
      Effect.gen(function* () {
        const { value } = yield* withSession(({ turn }) =>
          Effect.gen(function* () {
            yield* create;
            yield* turn(1, "A");
            yield* turn(2, "B");
            const endB = yield* newest();
            const atEnd = yield* rewindAfter(endB, rewindId(1));
            const beforeRewind = yield* rewindAfter(endB, rewindId(2));
            return { atEnd, beforeRewind };
          }),
        );
        expect(value.atEnd._tag).toBe("Rewound");
        expect(value.beforeRewind._tag).toBe("Rewound");
      }).pipe(Effect.scoped),
  );

  it.effect("answers NotAPlace for the entry directly before a job report", () =>
    Effect.gen(function* () {
      const { value } = yield* withSession(({ turn, next }) =>
        Effect.gen(function* () {
          yield* create;
          yield* turn(1, "A");
          const end = yield* newest();
          yield* Actions.call(LoopApi.actions.notify, {
            session: S1,
            id: InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXN1"),
            text: "14 PASSED",
            start: end,
          });
          yield* reply(yield* next, text("noted"));
          yield* until(S1, runEnds(2));
          return { answer: yield* rewindAfter(end, rewindId(1)), entries: yield* readAll(S1) };
        }),
      );
      expect(value.answer).toStrictEqual({ _tag: "NotAPlace" });
      expect(value.entries.some(({ kind }) => kind === "rewind")).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect("writes one rewind entry when two calls with one id run at once", () =>
    Effect.gen(function* () {
      const { value } = yield* withSession(({ turn }) =>
        Effect.gen(function* () {
          yield* create;
          yield* turn(1, "A");
          const a = yield* newest();
          yield* turn(2, "B");
          const answers = yield* Effect.all(
            [rewindAfter(a, rewindId(1)), rewindAfter(a, rewindId(1))],
            { concurrency: "unbounded" },
          );
          return { answers, entries: yield* readAll(S1) };
        }),
      );
      expect(value.answers.map(({ _tag }) => _tag).toSorted()).toStrictEqual([
        "Duplicate",
        "Rewound",
      ]);
      expect(value.entries.filter(({ kind }) => kind === "rewind")).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "answers Busy and writes no rewind entry when a run starts between its check of the session and its write",
    () =>
      Effect.gen(function* () {
        const { answered, entries } = yield* racedBy([
          {
            kind: "input",
            key: InputId.make("01KDVDNC7Q2YJ4TW0N8X9PRB5M"),
            data: { from: "test/ui", text: "D" },
          },
          { kind: "run-start", data: {} },
        ]);
        expect(answered).toStrictEqual({ _tag: "Busy" });
        expect(entries.map(({ kind }) => kind)).toStrictEqual([...ended, "input", "run-start"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers Duplicate, not Busy, when a call with the same id writes its rewind and opens a run for its message between its read of the rewinds and its next read",
    () =>
      Effect.gen(function* () {
        const { answered, entries } = yield* racedBy(
          (first) => [
            { kind: "rewind", key: `rewind:${rewindId(1)}`, data: { after: first } },
            {
              kind: "input",
              key: InputId.make("01KDVDNC7Q2YJ4TW0N8X9PRB5M"),
              data: { from: "test/ui", text: "D" },
            },
            { kind: "run-start", data: {} },
          ],
          "rewind",
        );
        expect(answered._tag).toBe("Duplicate");
        expect(entries.map(({ kind }) => kind)).toStrictEqual([
          ...ended,
          "rewind",
          "input",
          "run-start",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "checks the session again when another entry lands between its check and its write, and rewinds the session that is still idle",
    () =>
      Effect.gen(function* () {
        const { answered, entries } = yield* racedBy([{ kind: "acme-note", data: { x: 1 } }]);
        expect(answered).toStrictEqual({ _tag: "Rewound", seq: entries.at(-1)?.seq });
        expect(entries.map(({ kind }) => kind)).toStrictEqual([...ended, "acme-note", "rewind"]);
      }).pipe(Effect.scoped),
  );
});

type Entries = (typeof TranscriptApi.actions.write.input.Type)["entries"];

const ended = ["model", "input", "run-start", "model-result", "run-end"];

// S1 holds input A answered and ended; rewind/to goes back to before A, and the first read of run marks
// after that call (or of the kind trigger names) writes entries to S1 once it has answered.
const racedBy = (entriesOf: Entries | ((first: Seq) => Entries), trigger = "run-start") =>
  Effect.gen(function* () {
    let entries: Entries = [{ kind: "acme-note", data: {} }];
    const race = { armed: false };
    const racing: typeof transcript = {
      ...transcript,
      setup: () =>
        Effect.map(transcript.setup(), (handlers) => ({
          ...handlers,
          read: {
            run: (read, call) =>
              Effect.tap(handlers.read.run(read, call), () => {
                if (!race.armed || read.where?.values.includes(trigger) !== true)
                  return Effect.void;
                race.armed = false;
                return handlers.write.run({ session: read.session, entries }, call);
              }),
          },
        })),
    };
    const { value } = yield* withSession(
      ({ turn }) =>
        Effect.gen(function* () {
          yield* create;
          yield* turn(1, "A");
          const first = (yield* readAll(S1))[0]?.seq ?? Seq.make(0);
          entries = typeof entriesOf === "function" ? entriesOf(first) : entriesOf;
          race.armed = true;
          const answered = yield* rewindAfter(first, rewindId(1));
          if (race.armed) return yield* Effect.die("no read of run marks raced the rewind");
          return { answered, entries: yield* readAll(S1) };
        }),
      { transcript: racing },
    );
    return value;
  });

const note = (x: number) =>
  Actions.call(TranscriptApi.actions.write, {
    session: S1,
    entries: [{ kind: "acme-note", data: { x } }],
  });

// A plugin whose name sorts before pico/rewind, which records the kinds of the entries of each
// request at extend, the stage after the one pico/rewind's handler runs in.
const spy = (seen: Array<ReadonlyArray<string>>) =>
  Plugin.define(Plugin.api("acme/spy", {}), {
    requires: [LoopApi],
    setup: () =>
      Hooks.on(
        LoopApi.hooks.request,
        (request) =>
          Effect.sync(() => {
            seen.push(request.entries.map(({ kind }) => kind));
            return request;
          }),
        { stage: "extend" },
      ),
  });

describe("the requests of a rewound session", () => {
  it.effect(
    "reach a request handler of a plugin whose name sorts before pico/rewind with no entry of the rewound range, whatever its kind",
    () =>
      Effect.gen(function* () {
        const kinds: Array<ReadonlyArray<string>> = [];
        yield* withSession(
          ({ turn }) =>
            Effect.gen(function* () {
              yield* create;
              yield* turn(1, "A");
              const b = yield* turn(2, "B");
              yield* note(1);
              yield* rewindTo(b);
              yield* note(2);
              yield* turn(3, "C");
            }),
          { plugins: [["spy", spy(kinds)]] },
        );
        expect(kinds.at(-1)).toStrictEqual([...ended, "rewind", "acme-note", "input", "run-start"]);
      }).pipe(Effect.scoped),
  );

  it.effect("offer the model no tool of pico/rewind", () =>
    Effect.gen(function* () {
      const { seen } = yield* withSession(({ turn }) =>
        Effect.gen(function* () {
          yield* create;
          yield* turn(1, "A");
        }),
      );
      expect(seen.map(({ tools }) => tools)).toStrictEqual([[]]);
    }).pipe(Effect.scoped),
  );
});
