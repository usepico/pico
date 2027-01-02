import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { type Script, tempDir, withKernel } from "@usepico/kernel/testing";
import { Actions } from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { nextRequest, scriptedModels, fable } from "@usepico/models/testing";
import { transcript } from "@usepico/transcript";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import { holdRuns } from "./index.ts";

const session = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
const input = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");

describe("pico/hold-runs", () => {
  it.effect("keeps an open run from resuming at a start, and is off unless it is turned on", () =>
    Effect.gen(function* () {
      expect(holdRuns.defaultEnabled).toBe(false);
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const run = <A>(script: Script<A>, held: boolean) =>
        withKernel(
          [
            ["transcript", transcript],
            ["models", models.definition],
            ["loop", loop],
            ...(held ? [["hold-runs", holdRuns] as const] : []),
          ],
          script,
          { dir },
        );
      yield* run(
        Effect.gen(function* () {
          yield* Actions.call(LoopApi.actions.create, { id: session, cwd: "/tmp/w", model: fable });
          yield* Actions.call(LoopApi.actions.send, { session, id: input, text: "hello" });
          yield* nextRequest(models);
        }),
        false,
      );
      const asked = models.seen.length;
      yield* run(
        Effect.gen(function* () {
          yield* Effect.repeat(Effect.yieldNow, { times: 100 });
          const { entries } = yield* Actions.call(TranscriptApi.actions.read, { session });
          expect(entries.map(({ kind }) => kind)).toStrictEqual(["model", "input", "run-start"]);
        }),
        true,
      );
      expect(models.seen).toHaveLength(asked);
      yield* run(nextRequest(models), false);
      expect(models.seen).toHaveLength(asked + 1);
    }).pipe(Effect.scoped),
  );
});
