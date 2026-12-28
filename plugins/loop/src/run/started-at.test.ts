import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { Actions, Hooks } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { ToolCallId, ToolName } from "@usepico/models/api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  answer,
  asUi,
  fable,
  I1,
  I2,
  nextRequest,
  reply,
  replyWith,
  runEnds,
  S1,
  scriptedModels,
  started,
  text,
  transient,
  untilSleeping,
  until,
} from "../../test/loop.ts";

const toolCall = LoopApi.hooks["tool-call"];
const printCall = {
  type: "call",
  id: ToolCallId.make("call_1"),
  name: ToolName.make("print"),
  input: {},
} as const;

const asJson = Schema.decodeUnknownSync(Schema.Json);
const Stamped = Schema.Struct({
  at: Schema.Int,
  data: Schema.Record(Schema.String, Schema.Unknown),
});
const jsonText = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeStamped = Schema.decodeUnknownSync(Stamped);

const named = (entries: ReadonlyArray<{ readonly kind: string }>, kind: string) =>
  entries.filter((entry) => entry.kind === kind).map((entry) => decodeStamped(entry));

describe("startedAt of a model-result and a tool-result", () => {
  it.effect("a model-result has the time its request started, before the 500 ms it took", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const entries = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* TestClock.adjust(1000);
          yield* started;
          const request = yield* nextRequest(models);
          yield* TestClock.adjust(500);
          yield* reply(request, text("先看一下电源"));
          return yield* until(S1, runEnds(1));
        }),
      );
      const [result] = named(entries, "model-result");
      expect(result?.data.startedAt).toBe(1000);
      expect(result?.at).toBe(1500);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "a retried request starts after the retry wait, and the failed one has its own startedAt",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const entries = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* TestClock.adjust(1000);
            yield* started;
            const failing = yield* nextRequest(models);
            yield* TestClock.adjust(500);
            yield* reply(failing, transient(2000));
            yield* untilSleeping(2000);
            yield* TestClock.adjust(2000);
            yield* answer(models, text("先看一下电源"));
            return yield* until(S1, runEnds(1));
          }),
        );
        const [failed, retried] = named(entries, "model-result");
        expect(failed?.data).toMatchObject({ _tag: "Error", startedAt: 1000 });
        expect(failed?.at).toBe(1500);
        expect(retried?.data.startedAt).toBe(3500);
      }).pipe(Effect.scoped),
  );

  it.effect("a request starts after the request hooks ran", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const entries = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* started;
          yield* answer(models, text("先看一下电源"));
          return yield* until(S1, runEnds(1));
        }),
        {
          more: () =>
            Hooks.on(
              LoopApi.hooks.request,
              (value) => Effect.andThen(TestClock.adjust(300), Effect.succeed(value)),
              { stage: "extend" },
            ),
        },
      );
      expect(named(entries, "model-result")[0]?.data.startedAt).toBe(300);
    }).pipe(Effect.scoped),
  );

  it.effect("a tool-result has the time its tool call started, also for a tool that fails", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const entries = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* TestClock.adjust(1000);
          yield* started;
          yield* answer(
            models,
            replyWith([printCall, { ...printCall, id: ToolCallId.make("c2") }]),
          );
          yield* answer(models, text("好了"));
          return yield* until(S1, runEnds(1));
        }),
        {
          more: () =>
            Hooks.on(
              toolCall,
              (value) =>
                Effect.andThen(
                  TestClock.adjust(200),
                  Effect.succeed({
                    ...value,
                    result: { failed: value.call.id === "c2", text: "printed" },
                  }),
                ),
              { stage: "extend" },
            ),
        },
      );
      const results = named(entries, "tool-result");
      expect(results.map(({ data }) => [data.failed, data.startedAt])).toStrictEqual([
        [false, 1000],
        [true, 1200],
      ]);
      expect(results.map(({ at }) => at)).toStrictEqual([1200, 1400]);
    }).pipe(Effect.scoped),
  );

  it.effect("a tool call no plugin runs is written failed with its startedAt", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const entries = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* TestClock.adjust(50);
          yield* started;
          yield* answer(models, replyWith([printCall]));
          yield* answer(models, text("好了"));
          return yield* until(S1, runEnds(1));
        }),
      );
      expect(named(entries, "tool-result")[0]?.data).toMatchObject({ failed: true, startedAt: 50 });
    }).pipe(Effect.scoped),
  );
});

describe("a session whose entries lack startedAt", () => {
  const sentAfterOldRun = (startedAt: { readonly startedAt?: number }) =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      return yield* asUi(
        models,
        Effect.gen(function* () {
          yield* Actions.call(LoopApi.actions.create, {
            id: S1,
            cwd: "/tmp/w",
            model: fable,
          });
          const opened = yield* Actions.call(TranscriptApi.actions.write, {
            session: S1,
            entries: [
              { kind: "input", key: I1, data: { from: "test/ui", text: "打印机打印不了" } },
              { kind: "run-start", data: {} },
            ],
          });
          if (opened._tag !== "Written") return expect.fail(`wrote ${opened._tag}`);
          const start = opened.seqs[1];
          yield* Actions.call(TranscriptApi.actions.write, {
            session: S1,
            entries: [
              {
                kind: "model-result",
                data: asJson({ ...replyWith([printCall]), seen: start, ...startedAt }),
              },
              {
                kind: "tool-result",
                data: { call: "call_1", failed: false, text: "printed", ...startedAt },
              },
              { kind: "run-end", data: { _tag: "Done" } },
            ],
          });
          yield* Actions.call(LoopApi.actions.send, {
            session: S1,
            id: I2,
            text: "还是不行",
          });
          const request = yield* answer(models, text("再试一次"));
          const entries = yield* until(S1, runEnds(2));
          return { request: request.input, entries };
        }),
      );
    });

  it.effect(
    "opens and runs, and sends the model the same whole request as one whose entries have it",
    () =>
      Effect.gen(function* () {
        const withStart = yield* sentAfterOldRun({ startedAt: 7 });
        const without = yield* sentAfterOldRun({});
        const keyed = (run: typeof withStart) =>
          [named(run.entries, "model-result")[0], named(run.entries, "tool-result")[0]].map(
            (entry) => entry !== undefined && "startedAt" in entry.data,
          );
        expect(keyed(withStart)).toStrictEqual([true, true]);
        expect(keyed(without)).toStrictEqual([false, false]);
        expect(jsonText(without.request)).toBe(jsonText(withStart.request));
        expect(without.request.messages).toHaveLength(4);
      }).pipe(Effect.scoped),
  );
});
