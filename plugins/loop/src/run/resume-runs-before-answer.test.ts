import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { Actions, Hooks } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { Seq } from "@usepico/transcript/api";
import {
  answer,
  asUi,
  fable,
  I1,
  I2,
  I3,
  nextRequest,
  readAll,
  S1,
  S2,
  scriptedModels,
  settle,
  tempDir,
  text,
  user,
} from "../../test/loop.ts";
import { InputId } from "../input-id.ts";
import { answeringLater, kinds, resumeRuns } from "../../test/resume-runs.ts";

const I4 = InputId.make("01KDVDNB2B3W6KX8M3RXZ0Q4QV");

const { create, notify, send } = LoopApi.actions;

const twoOpenRuns = Effect.gen(function* () {
  const dir = yield* tempDir;
  const models = yield* scriptedModels;
  yield* asUi(
    models,
    Effect.gen(function* () {
      for (const [id, input] of [
        [S1, I1],
        [S2, I2],
      ] as const) {
        yield* Actions.call(create, { id, cwd: "/tmp/w", model: fable });
        yield* Actions.call(send, { session: id, id: input, text: `hello ${id}` });
      }
      yield* nextRequest(models);
      yield* nextRequest(models);
    }),
    { dir },
  );
  return dir;
});

const delivered = Effect.gen(function* () {
  const sent = yield* Actions.call(send, { session: S1, id: I3, text: "more" });
  const noticed = yield* Actions.call(notify, {
    session: S2,
    id: I4,
    text: "job j1 done",
    start: Seq.make(0),
  });
  yield* settle;
  yield* TestClock.withLive(Effect.sleep("200 millis"));
  return [sent._tag, noticed._tag];
});

describe("a start before the resume-runs handlers have answered", () => {
  it.effect(
    "stores a send and a notice, then the answer false lets only the sent session go on",
    () =>
      Effect.gen(function* () {
        const dir = yield* twoOpenRuns;
        const models = yield* scriptedModels;
        const later = answeringLater();
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            const tags = yield* delivered;
            const early = models.seen.length;
            yield* later.answer(false);
            const request = (yield* answer(models, text("ok"))).input;
            yield* TestClock.withLive(Effect.sleep("200 millis"));
            return { tags, early, request, s2: yield* readAll(S2) };
          }),
          { dir, more: () => later.handler },
        );
        expect(seen.tags).toStrictEqual(["Sent", "Sent"]);
        expect(seen.early).toBe(0);
        expect(seen.request.messages).toStrictEqual([user(`hello ${S1}`), user("more")]);
        expect(models.seen).toHaveLength(1);
        expect(kinds(seen.s2)).toStrictEqual(["model", "input", "run-start", "input"]);
      }).pipe(Effect.scoped),
  );

  it.effect("starts every session once the answer is true", () =>
    Effect.gen(function* () {
      const dir = yield* twoOpenRuns;
      const models = yield* scriptedModels;
      const later = answeringLater();
      const seen = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* delivered;
          const early = models.seen.length;
          yield* later.answer(true);
          yield* nextRequest(models);
          yield* nextRequest(models);
          return { early, s2: yield* readAll(S2) };
        }),
        { dir, more: () => later.handler },
      );
      expect(seen.early).toBe(0);
      expect(models.seen).toHaveLength(2);
      expect(kinds(seen.s2)).toContain("resume");
    }).pipe(Effect.scoped),
  );

  it.effect("starts every session after the limit of a handler that hangs", () =>
    Effect.gen(function* () {
      const dir = yield* twoOpenRuns;
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        models,
        Effect.gen(function* () {
          const tags = yield* delivered;
          const early = models.seen.length;
          yield* TestClock.adjust("11 seconds");
          yield* nextRequest(models);
          yield* nextRequest(models);
          return { tags, early };
        }),
        { dir, more: () => Hooks.on(resumeRuns, () => Effect.never, { stage: "extend" }) },
      );
      expect(seen.tags).toStrictEqual(["Sent", "Sent"]);
      expect(seen.early).toBe(0);
      expect(models.seen).toHaveLength(2);
    }).pipe(Effect.scoped),
  );
});
