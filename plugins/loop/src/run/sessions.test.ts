import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import { Actions, Decision } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import {
  asUi,
  fable,
  I1,
  I2,
  I3,
  nextRequest,
  onActionCall,
  readAll,
  reply,
  runEnds,
  S1,
  S2,
  text,
  until,
  watchedModels,
} from "../../test/loop.ts";

const { create, interrupt, send } = LoopApi.actions;

describe("two sessions", () => {
  it.effect("run at once, and each run ends on its own", () =>
    Effect.gen(function* () {
      const models = yield* watchedModels;
      const writesI3 = Schema.is(
        Schema.Struct({ entries: Schema.Tuple([Schema.Struct({ key: Schema.Literal(I3) })]) }),
      );
      const seen = yield* asUi(
        models,
        Effect.gen(function* () {
          for (const id of [S1, S2])
            yield* Actions.call(create, { id, cwd: "/tmp/w", model: fable });
          yield* Actions.call(send, { session: S1, id: I1, text: `hello ${S1}` });
          const forS1 = yield* nextRequest(models);
          const failed = yield* Effect.exit(Actions.call(send, { session: S1, id: I3, text: "?" }));
          yield* Actions.call(send, { session: S2, id: I2, text: `hello ${S2}` });
          const forS2 = yield* nextRequest(models);
          expect(failed._tag).toBe("Failure");
          expect(forS2.input.cacheKey).toBe(S2);
          expect(yield* Queue.size(models.interrupted)).toBe(0);
          yield* reply(forS2, text("S2 done"));
          const s2 = yield* until(S2, runEnds(1));
          const s1Meanwhile = (yield* readAll(S1)).map(({ kind }) => kind);
          yield* reply(forS1, text("S1 done"));
          return { s2, s1Meanwhile, s1: yield* until(S1, runEnds(1)) };
        }),
        {
          more: () =>
            onActionCall((value) =>
              Effect.succeed(
                value.decision._tag === "Continue" && writesI3(value.decision.input)
                  ? { call: value.call, decision: Decision.block("disk full") }
                  : value,
              ),
            ),
        },
      );
      expect(seen.s1Meanwhile).toStrictEqual(["model", "input", "run-start"]);
      for (const [entries, said] of [
        [seen.s1, "S1 done"],
        [seen.s2, "S2 done"],
      ] as const)
        expect(entries.slice(-2).map(({ data }) => data)).toStrictEqual([
          { ...text(said), seen: entries[2]?.seq, startedAt: 0 },
          { _tag: "Done" },
        ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "a session whose interrupted request holds on does not hold up another session's run",
    () =>
      Effect.gen(function* () {
        const models = yield* watchedModels;
        models.stubborn.add(S1);
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            for (const id of [S1, S2])
              yield* Actions.call(create, { id, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
            const held = yield* nextRequest(models);
            const interrupting = yield* Effect.forkChild(Actions.call(interrupt, { session: S1 }));
            yield* until(S1, runEnds(1));
            yield* Actions.call(send, { session: S1, id: I2, text: "算了，查下墨盒" });
            yield* Actions.call(send, { session: S2, id: I3, text: "hello S2" });
            const forS2 = yield* nextRequest(models);
            const whileHeld = models.seen.map(({ cacheKey }) => cacheKey);
            yield* reply(forS2, text("S2 done"));
            const s2 = yield* until(S2, runEnds(1));
            yield* reply(held, text("too late"));
            const interrupted = yield* Fiber.join(interrupting);
            const forS1 = yield* nextRequest(models);
            yield* reply(forS1, text("好的"));
            return {
              whileHeld,
              s2: s2.at(-1)?.data,
              interrupted: interrupted._tag,
              s1: (yield* until(S1, runEnds(2))).map(({ kind }) => kind),
            };
          }),
        );
        expect(seen).toStrictEqual({
          whileHeld: [S1, S2],
          s2: { _tag: "Done" },
          interrupted: "Interrupted",
          s1: [
            "model",
            "input",
            "run-start",
            "run-end",
            "input",
            "run-start",
            "model-result",
            "run-end",
          ],
        });
      }).pipe(Effect.scoped),
  );
});
