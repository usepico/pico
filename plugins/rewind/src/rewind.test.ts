import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { InputId, LoopApi } from "@usepico/loop/api";
import { transcript } from "@usepico/transcript";
import { Seq, TranscriptApi } from "@usepico/transcript/api";
import {
  create,
  messages,
  readAll,
  rewindTo,
  S1,
  S9,
  said,
  user,
  withSession,
} from "../test/rewind.ts";

describe("rewind/to", () => {
  it.effect(
    "writes one rewind entry after the session's entries and answers Rewound with its seq; each later request leaves out every rewound input and all that followed it",
    () =>
      Effect.gen(function* () {
        const { value, seen } = yield* withSession(({ turn }) =>
          Effect.gen(function* () {
            yield* create;
            yield* turn(1, "A");
            const b = yield* turn(2, "B");
            const before = yield* readAll(S1);
            const rewound = yield* rewindTo(b);
            const after = yield* readAll(S1);
            yield* rewindTo(yield* turn(3, "C"));
            yield* turn(4, "D");
            return { b, before, rewound, after };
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
            key: null,
            data: { input: value.b },
          },
        ]);
        expect(messages(seen).slice(2)).toStrictEqual([
          [user("A"), said("a"), user("C")],
          [user("A"), said("a"), user("D")],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers Hidden for an input a rewind left out, NotAnInput for a seq that holds no input, and NoSession for a session that does not exist, and writes nothing",
    () =>
      Effect.gen(function* () {
        const { value } = yield* withSession(({ turn }) =>
          Effect.gen(function* () {
            yield* create;
            yield* turn(1, "A");
            const b = yield* turn(2, "B");
            const c = yield* turn(3, "C");
            yield* rewindTo(b);
            const before = yield* readAll(S1);
            const runStart = before.find(({ kind }) => kind === "run-start");
            if (runStart === undefined) return yield* Effect.die("the session has no run-start");
            const answers = [
              yield* rewindTo(b),
              yield* rewindTo(c),
              yield* rewindTo(runStart.seq),
              yield* rewindTo(Seq.make(999)),
              yield* rewindTo(Seq.make(0)),
              yield* rewindTo(Seq.make(Number.MAX_SAFE_INTEGER)),
              yield* rewindTo(b, S9),
            ];
            return { answers, before, after: yield* readAll(S1) };
          }),
        );
        expect(value.answers.map(({ _tag }) => _tag)).toStrictEqual([
          "Hidden",
          "Hidden",
          "NotAnInput",
          "NotAnInput",
          "NotAnInput",
          "NotAnInput",
          "NoSession",
        ]);
        expect(value.after).toStrictEqual(value.before);
      }).pipe(Effect.scoped),
  );

  it.effect("answers Busy and writes nothing while the session's run is open", () =>
    Effect.gen(function* () {
      const { value } = yield* withSession(({ next, send }) =>
        Effect.gen(function* () {
          yield* create;
          const a = yield* send(1, "A");
          yield* next;
          const before = yield* readAll(S1);
          return { busy: yield* rewindTo(a), before, after: yield* readAll(S1) };
        }),
      );
      expect(value.busy).toStrictEqual({ _tag: "Busy" });
      expect(value.after).toStrictEqual(value.before);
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
    "checks the session again when another entry lands between its check and its write, and rewinds the session that is still idle",
    () =>
      Effect.gen(function* () {
        const { answered, entries } = yield* racedBy([{ kind: "acme-note", data: { x: 1 } }]);
        expect(answered).toStrictEqual({ _tag: "Rewound", seq: entries.at(-1)?.seq });
        expect(entries.map(({ kind }) => kind)).toStrictEqual([...ended, "acme-note", "rewind"]);
      }).pipe(Effect.scoped),
  );
});

const ended = ["model", "input", "run-start", "model-result", "run-end"];

// S1 holds input A answered and ended; rewind/to rewinds to A, and the first read of run marks
// after that call starts writes entries to S1 once it has answered.
const racedBy = (entries: (typeof TranscriptApi.actions.write.input.Type)["entries"]) =>
  Effect.gen(function* () {
    const race = { armed: false };
    const racing: typeof transcript = {
      ...transcript,
      setup: (settings) =>
        Effect.map(transcript.setup(settings), (handlers) => ({
          ...handlers,
          read: {
            run: (read, call) =>
              Effect.tap(handlers.read.run(read, call), () => {
                if (!race.armed || read.where?.values.includes("run-start") !== true)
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
          const a = yield* turn(1, "A");
          race.armed = true;
          const answered = yield* rewindTo(a);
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
