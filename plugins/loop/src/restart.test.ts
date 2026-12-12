import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import { Actions } from "@pico/kernel-api";
import { LoopApi } from "@pico/plugin-loop/api";
import {
  answer,
  asUi,
  dataDir,
  fable,
  I1,
  nextRequest,
  runEnds,
  S1,
  scriptedModels,
  shown,
  text,
  transient,
  until,
  untilSleeping,
  user,
} from "../test/loop.ts";

const { create, send } = LoopApi.actions;
const started = Effect.gen(function* () {
  yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
  yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
});

describe("a restart on the same data dir", () => {
  it.effect("writes resume for a run left open and finishes it without any call", () =>
    Effect.gen(function* () {
      const dir = yield* dataDir;
      const models1 = yield* scriptedModels;
      yield* asUi(dir, models1, Effect.andThen(started, nextRequest(models1)));
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          const request = yield* answer(models, text("先看一下电源"));
          return { request: request.input, entries: yield* until(S1, runEnds(1)) };
        }),
      );
      expect(shown(seen.entries).slice(2)).toStrictEqual([
        { kind: "run-start", key: null, data: {} },
        { kind: "resume", key: null, data: {} },
        {
          kind: "model-result",
          key: null,
          data: { ...text("先看一下电源"), seen: seen.entries[3]?.seq },
        },
        { kind: "run-end", key: null, data: { _tag: "Done" } },
      ]);
      expect(seen.request.messages).toStrictEqual([user("打印机打印不了")]);
    }).pipe(Effect.scoped),
  );

  it.effect("counts the resume as a stall, so four errors and a restart end the run Failed", () =>
    Effect.gen(function* () {
      const dir = yield* dataDir;
      const models1 = yield* scriptedModels;
      yield* asUi(
        dir,
        models1,
        Effect.gen(function* () {
          yield* started;
          for (const _ of [1, 2, 3, 4]) yield* answer(models1, transient(0));
          return yield* nextRequest(models1);
        }),
      );
      const models = yield* scriptedModels;
      const ended = yield* asUi(
        dir,
        models,
        Effect.raceFirst(
          Effect.map(until(S1, runEnds(1)), (entries) => shown(entries).slice(-2)),
          Effect.as(Queue.take(models.requests), "the model was called again"),
        ),
      );
      expect(ended).toStrictEqual([
        { kind: "resume", key: null, data: {} },
        {
          kind: "run-end",
          key: null,
          data: { _tag: "Failed", error: "no progress after 5 attempts" },
        },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "a Transient error retried across restarts ends the run Failed at the stall cap, one request per kernel",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const kernels: Array<{ readonly requests: number; readonly outcome: string }> = [];
        while (kernels.length < 6 && kernels.at(-1)?.outcome !== "ended") {
          const models = yield* scriptedModels;
          const first = kernels.length === 0;
          kernels.push(
            yield* asUi(
              dir,
              models,
              Effect.gen(function* () {
                if (first) yield* started;
                yield* answer(models, transient(2000));
                const outcome = yield* Effect.raceFirst(
                  Effect.as(until(S1, runEnds(1)), "ended"),
                  Effect.as(untilSleeping(2000), "waiting"),
                );
                return { requests: models.seen.length, outcome };
              }),
            ),
          );
        }
        expect(kernels).toStrictEqual([
          { requests: 1, outcome: "waiting" },
          { requests: 1, outcome: "waiting" },
          { requests: 1, outcome: "ended" },
        ]);
        const models = yield* scriptedModels;
        const entries = yield* asUi(dir, models, until(S1, runEnds(1)));
        const error = transient(2000);
        expect(shown(entries).slice(3)).toStrictEqual([
          { kind: "model-result", key: null, data: { ...error, seen: entries[2]?.seq } },
          { kind: "resume", key: null, data: {} },
          { kind: "model-result", key: null, data: { ...error, seen: entries[4]?.seq } },
          { kind: "resume", key: null, data: {} },
          { kind: "model-result", key: null, data: { ...error, seen: entries[6]?.seq } },
          {
            kind: "run-end",
            key: null,
            data: { _tag: "Failed", error: "no progress after 5 attempts" },
          },
        ]);
        expect(models.seen).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );
});
