import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { Actions } from "@pico/kernel-api";
import { LoopApi } from "@pico/plugin-loop/api";
import { called, resultsIn, said } from "../test/fake-anthropic.ts";
import {
  ask,
  dataDir,
  I2,
  KitApi,
  kinds,
  kitPlugin,
  readAll,
  runEnds,
  S1,
  until,
  withKernel,
} from "../test/tools.ts";

const hangGroup = {
  group: "kit",
  description: "Odd jobs.",
  tools: [{ tool: "kit_hang", action: KitApi.actions.hang.name, mode: "eager" }],
} as const;

describe("a tool call the run does not finish", () => {
  it.effect(
    "an interrupt stops the tool's action and writes no tool-result, and the next run's request answers the call as failed, the run ended",
    () =>
      Effect.gen(function* () {
        const kit = yield* kitPlugin([hangGroup]);
        const { result, bodies } = yield* withKernel(
          yield* dataDir,
          [[called("call_1", "kit_hang", {})], [said("刚才被打断了")]],
          [kit.definition],
          Effect.gen(function* () {
            yield* ask("等一下");
            yield* Deferred.await(kit.hanging);
            yield* Actions.call(LoopApi.actions.interrupt, { session: S1 });
            yield* Deferred.await(kit.stopped);
            const interrupted = yield* readAll(S1);
            yield* Actions.call(LoopApi.actions.send, { session: S1, id: I2, text: "怎么停了" });
            yield* until(S1, runEnds(2));
            return interrupted;
          }),
        );
        expect(kinds(result).slice(3)).toStrictEqual(["model-result", "run-end"]);
        expect(result.at(-1)?.data).toStrictEqual({ _tag: "Interrupted" });
        expect(resultsIn(bodies[1])).toStrictEqual([
          { call: "call_1", failed: true, text: "interrupted: the run ended" },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "a restart during the tool's action writes resume, does not run the action again, and the request answers the call as failed, pico restarted",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const first = yield* kitPlugin([hangGroup]);
        yield* withKernel(
          dir,
          [[called("call_1", "kit_hang", {})]],
          [first.definition],
          Effect.andThen(ask("等一下"), Deferred.await(first.hanging)),
        );
        const second = yield* kitPlugin([hangGroup]);
        const { result, bodies } = yield* withKernel(
          dir,
          [[said("刚才重启了")]],
          [second.definition],
          until(S1, runEnds(1)),
        );
        expect(second.hangs()).toBe(0);
        expect(kinds(result).slice(3)).toStrictEqual([
          "model-result",
          "resume",
          "model-result",
          "run-end",
        ]);
        expect(resultsIn(bodies[0])).toStrictEqual([
          { call: "call_1", failed: true, text: "interrupted: pico restarted while this ran" },
        ]);
      }).pipe(Effect.scoped),
  );
});
