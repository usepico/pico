import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { ActionFailed, Actions, Invalid } from "@pico/kernel-api";
import { LoopApi } from "@pico/plugin-loop/api";
import { ToolCallId, ToolName } from "@pico/plugin-models-next/api";
import { TranscriptApi } from "@pico/plugin-transcript/api";
import {
  answer,
  asUi,
  dataDir,
  fable,
  I1,
  nextRequest,
  type ReplyOutput,
  replyWith,
  runEnds,
  S1,
  scriptedModels,
  shown,
  text,
  transient,
  until,
  untilSleeping,
} from "../test/loop.ts";

const { create, interrupt, send } = LoopApi.actions;
const started = Effect.gen(function* () {
  yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
  yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
});
const results = (entries: ReadonlyArray<{ readonly kind: string; readonly data: unknown }>) =>
  entries
    .filter(({ kind }) => kind === "model-result" || kind === "run-end")
    .map(({ data }) => data);
const rejected = (message: string): ReplyOutput => ({
  _tag: "Error",
  model: fable,
  error: { _tag: "Rejected", message },
});

describe("a run's model errors", () => {
  it.effect(
    "a Transient error waits its after before the next request, and a later Reply ends the run Done",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* started;
            const counts: Array<number> = [];
            for (const _ of [1, 2]) {
              yield* answer(models, transient(2000));
              yield* untilSleeping(2000);
              yield* TestClock.adjust(1999);
              counts.push(models.seen.length);
              yield* TestClock.adjust(1);
            }
            yield* answer(models, text("先看一下电源"));
            return { counts, entries: yield* until(S1, runEnds(1)) };
          }),
        );
        expect(seen.counts).toStrictEqual([1, 2]);
        expect(results(seen.entries).map((data) => (data as { _tag: string })._tag)).toStrictEqual([
          "Error",
          "Error",
          "Reply",
          "Done",
        ]);
        expect(models.seen).toHaveLength(3);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "a Transient error without after waits 2 s, then 4 s after the second one in a row",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const counts = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* started;
            const counts: Array<number> = [];
            for (const wait of [2000, 4000]) {
              yield* answer(models, transient());
              yield* untilSleeping(wait);
              yield* TestClock.adjust(wait - 1);
              counts.push(models.seen.length);
              yield* TestClock.adjust(1);
            }
            yield* answer(models, text("先看一下电源"));
            yield* until(S1, runEnds(1));
            return counts;
          }),
        );
        expect(counts).toStrictEqual([1, 2]);
        expect(models.seen).toHaveLength(3);
      }).pipe(Effect.scoped),
  );

  it.effect("five Transient errors in a row end the run Failed after five requests", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const entries = yield* asUi(
        yield* dataDir,
        models,
        Effect.gen(function* () {
          yield* started;
          for (const _ of [1, 2, 3, 4, 5]) yield* answer(models, transient(0));
          return yield* Effect.raceFirst(
            until(S1, runEnds(1)),
            Effect.andThen(nextRequest(models), Effect.die("a sixth request")),
          );
        }),
      );
      expect(shown(entries).at(-1)?.data).toStrictEqual({
        _tag: "Failed",
        error: "no progress after 5 attempts",
      });
      expect(models.seen).toHaveLength(5);
    }).pipe(Effect.scoped),
  );

  it.effect("a Rejected error ends the run Failed with its message after one request", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const entries = yield* asUi(
        yield* dataDir,
        models,
        Effect.andThen(
          Effect.andThen(started, answer(models, rejected("bad request"))),
          until(S1, runEnds(1)),
        ),
      );
      expect(shown(entries).at(-1)?.data).toStrictEqual({ _tag: "Failed", error: "bad request" });
      expect(models.seen).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect("a run of a session that has no model ends Failed without a request", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const entries = yield* asUi(
        yield* dataDir,
        models,
        Effect.gen(function* () {
          yield* Actions.call(TranscriptApi.actions.create, { id: S1, cwd: "/tmp/w" });
          yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
          return yield* until(S1, runEnds(1));
        }),
      );
      expect(shown(entries)).toStrictEqual([
        { kind: "input", key: I1, data: { from: "test/ui", text: "打印机打印不了" } },
        { kind: "run-start", key: null, data: {} },
        { kind: "run-end", key: null, data: { _tag: "Failed", error: "session has no model" } },
      ]);
      expect(models.seen).toHaveLength(0);
    }).pipe(Effect.scoped),
  );

  it.effect("a reply call that fails ends the run Failed with the failure's message", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const failure = new ActionFailed({ reason: new Invalid({ message: "messages: bad part" }) });
      const entries = yield* asUi(
        yield* dataDir,
        models,
        Effect.gen(function* () {
          yield* started;
          yield* Deferred.fail((yield* nextRequest(models)).answer, failure);
          return yield* until(S1, runEnds(1));
        }),
      );
      expect(
        shown(entries)
          .slice(-2)
          .map(({ kind }) => kind),
      ).toStrictEqual(["run-start", "run-end"]);
      expect(shown(entries).at(-1)?.data).toStrictEqual({
        _tag: "Failed",
        error: "messages: bad part",
      });
    }).pipe(Effect.scoped),
  );

  it.effect("a Reply that calls a tool ends the run Failed, since the loop offers none", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const call = replyWith([
        {
          type: "call",
          id: ToolCallId.make("call_1"),
          name: ToolName.make("bash"),
          input: { command: "lpstat -p" },
        },
      ]);
      const entries = yield* asUi(
        yield* dataDir,
        models,
        Effect.andThen(Effect.andThen(started, answer(models, call)), until(S1, runEnds(1))),
      );
      expect(results(entries).map((data) => (data as { _tag: string })._tag)).toStrictEqual([
        "Reply",
        "Failed",
      ]);
      expect(shown(entries).at(-1)?.data).toStrictEqual({
        _tag: "Failed",
        error: "no tools were offered",
      });
    }).pipe(Effect.scoped),
  );
});

describe("a run that cannot read its session", () => {
  it.effect("ends Failed, so a later interrupt finds no open run", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        yield* dataDir,
        models,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* Actions.call(TranscriptApi.actions.write, {
            session: S1,
            entries: [{ kind: "input", key: "broken", data: { from: "test/ui" } }],
          });
          yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
          const entries = yield* until(S1, runEnds(1));
          return { entries, interrupted: yield* Actions.call(interrupt, { session: S1 }) };
        }),
      );
      expect(shown(seen.entries).map(({ kind }) => kind)).toStrictEqual([
        "model",
        "input",
        "input",
        "run-start",
        "run-end",
      ]);
      expect(seen.entries.at(-1)?.data).toStrictEqual({
        _tag: "Failed",
        error: expect.any(String),
      });
      expect(seen.interrupted).toStrictEqual({ _tag: "Idle" });
      expect(models.seen).toHaveLength(0);
    }).pipe(Effect.scoped),
  );
});
