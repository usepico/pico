import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import { Actions, Hooks } from "@usepico/kernel-api";
import { InputId, LoopApi, type LoopEntry } from "@usepico/loop/api";
import { type Entry, TranscriptApi } from "@usepico/transcript/api";
import {
  answer,
  asUi,
  dataDir,
  fable,
  I1,
  I2,
  I3,
  nextRequest,
  reply,
  runEnds,
  S1,
  scriptedModels,
  text,
  until,
  user,
} from "../test/loop.ts";

const { create, send } = LoopApi.actions;

const assistant = (said: string) => ({
  role: "assistant",
  model: fable,
  parts: [{ type: "text", text: said }],
});

const problemsInto = (lines: Array<unknown>) =>
  Logger.layer([
    Logger.make<unknown, void>(({ logLevel, message }) => {
      if (logLevel === "Warn" || logLevel === "Error" || logLevel === "Fatal") lines.push(message);
    }),
  ]);

const ends = (entries: ReadonlyArray<Entry>) =>
  entries.filter(({ kind }) => kind === "run-end").map(({ data }) => data);

// S1 holds a finished exchange, "hi" answered "hello", then the entries write puts in it, and then
// "again" and "third" are sent, each ended before the next, and answered when answered is true.
const afterWrite = (
  entries: (typeof TranscriptApi.actions.write.input.Type)["entries"],
  answered = true,
) =>
  Effect.gen(function* () {
    const models = yield* scriptedModels;
    const errors: Array<unknown> = [];
    const passed: Array<ReadonlyArray<LoopEntry>> = [];
    const transcript = yield* asUi(
      yield* dataDir,
      models,
      Effect.gen(function* () {
        yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
        yield* Actions.call(send, { session: S1, id: I1, text: "hi" });
        yield* answer(models, text("hello"));
        yield* until(S1, runEnds(1));
        yield* Actions.call(TranscriptApi.actions.write, { session: S1, entries });
        yield* Actions.call(send, { session: S1, id: I2, text: "again" });
        if (answered) yield* answer(models, text("again to you"));
        yield* until(S1, runEnds(2));
        yield* Actions.call(send, { session: S1, id: I3, text: "third" });
        if (answered) yield* answer(models, text("third to you"));
        return yield* until(S1, runEnds(3));
      }),
      () =>
        Hooks.on(
          LoopApi.hooks.request,
          (value) => Effect.sync(() => (passed.push(value.entries), value)),
          { stage: "filter" },
        ),
    ).pipe(Effect.provide(problemsInto(errors)));
    return { models, errors, passed, transcript };
  });

describe("an entry of a kind pico/loop does not write", () => {
  it.effect(
    "turns into no message, and the runs after it end Done without a warning or error logged",
    () =>
      Effect.gen(function* () {
        const { models, errors, transcript } = yield* afterWrite([
          { kind: "acme-note", data: { x: 1 } },
        ]);
        expect(models.seen.map(({ messages }) => messages)).toStrictEqual([
          [user("hi")],
          [user("hi"), assistant("hello"), user("again")],
          [user("hi"), assistant("hello"), user("again"), assistant("again to you"), user("third")],
        ]);
        expect(ends(transcript)).toStrictEqual([
          { _tag: "Done" },
          { _tag: "Done" },
          { _tag: "Done" },
        ]);
        expect(errors).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "reaches a filter handler of the request hook in entries, with its seq, key and data",
    () =>
      Effect.gen(function* () {
        const { passed, transcript } = yield* afterWrite([
          { kind: "acme-note", key: "n1", data: { x: 1 } },
        ]);
        const note = transcript.find(({ kind }) => kind === "acme-note");
        expect(note).toBeDefined();
        expect(passed[1]?.filter(({ kind }) => kind === "acme-note")).toStrictEqual([
          { seq: note?.seq, kind: "acme-note", key: "n1", data: { x: 1 } },
        ]);
        expect(passed[1]?.map(({ kind }) => kind)).toStrictEqual([
          "model",
          "input",
          "run-start",
          "model-result",
          "run-end",
          "acme-note",
          "input",
          "run-start",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "written while a run waits on the model leaves the run to write its reply and end Done, and the next run too",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const errors: Array<unknown> = [];
        const transcript = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "hi" });
            const pending = yield* nextRequest(models);
            yield* Actions.call(TranscriptApi.actions.write, {
              session: S1,
              entries: [{ kind: "acme-note", data: { x: 1 } }],
            });
            yield* reply(pending, text("hello"));
            yield* until(S1, runEnds(1));
            yield* Actions.call(send, { session: S1, id: I2, text: "again" });
            yield* answer(models, text("again to you"));
            return yield* until(S1, runEnds(2));
          }),
        ).pipe(Effect.provide(problemsInto(errors)));
        expect(transcript.map(({ kind }) => kind)).toStrictEqual([
          "model",
          "input",
          "run-start",
          "acme-note",
          "model-result",
          "run-end",
          "input",
          "run-start",
          "model-result",
          "run-end",
        ]);
        expect(ends(transcript)).toStrictEqual([{ _tag: "Done" }, { _tag: "Done" }]);
        expect(errors).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );
});

describe("an entry of kind input whose data is not an input", () => {
  it.effect(
    "ends each run that reads it Failed with the decode error at its place in the session, and logs the error",
    () =>
      Effect.gen(function* () {
        const { models, errors, transcript } = yield* afterWrite(
          [
            {
              kind: "input",
              key: InputId.make("01KDVDNC7Q2YJ4TW0N8X9PRB5M"),
              data: { from: "test/ui", txt: "oops" },
            },
          ],
          false,
        );
        // The broken input follows model, input, run-start, model-result and run-end.
        const failed = { _tag: "Failed", error: 'Missing key\n  at [5]["data"]["text"]' };
        expect(models.seen).toHaveLength(1);
        expect(ends(transcript)).toStrictEqual([{ _tag: "Done" }, failed, failed]);
        expect(errors).toStrictEqual([
          ["the run stopped on an error; it ends Failed"],
          ["the run stopped on an error; it ends Failed"],
        ]);
      }).pipe(Effect.scoped),
  );
});
