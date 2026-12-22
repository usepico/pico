import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { calling, create, rule, runsEnded, send, text, withMemory } from "../test/memory.ts";
import { rule as endedRunsRule, said, user } from "../test/prune.ts";

describe("pico/fold", () => {
  it.effect(
    "drops the memory_write call of an ended run from the next run's request, which keeps the run's input and last reply and ends with a notice of the entry that call wrote",
    () =>
      Effect.gen(function* () {
        const request = yield* withMemory(({ answer }) =>
          Effect.gen(function* () {
            yield* create();
            yield* send("U1");
            yield* answer(
              calling("memory_write", { key: "status/daemon", summary: "daemon on abc" }),
            );
            yield* answer(text("noted"));
            yield* runsEnded(1);
            yield* send("U2");
            return yield* answer(text("ok"));
          }),
        );
        expect(request.messages).toStrictEqual([
          user("U1"),
          said("noted"),
          user("U2"),
          user(
            "[from pico/fold]\n<memory>\nstatus/daemon #1 (1 run ago): daemon on abc\n</memory>",
          ),
        ]);
        expect(request.system).toStrictEqual([endedRunsRule, rule]);
      }).pipe(Effect.scoped),
  );
});
