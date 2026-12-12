import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@pico/kernel-api";
import { LoopApi } from "@pico/plugin-loop/api";
import {
  asUi,
  dataDir,
  fable,
  I1,
  I2,
  nextRequest,
  readAll,
  reply,
  runEnds,
  S1,
  S2,
  scriptedModels,
  text,
  until,
} from "../test/loop.ts";

const { create, send } = LoopApi.actions;

describe("two sessions", () => {
  it.effect("run at once, and each run ends on its own", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        yield* dataDir,
        models,
        Effect.gen(function* () {
          for (const [id, input] of [
            [S1, I1],
            [S2, I2],
          ] as const) {
            yield* Actions.call(create, { id, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: id, id: input, text: `hello ${id}` });
          }
          const requests = [yield* nextRequest(models), yield* nextRequest(models)];
          const forS2 = requests.find(({ input }) => input.cacheKey === S2);
          const forS1 = requests.find(({ input }) => input.cacheKey === S1);
          if (forS1 === undefined || forS2 === undefined) return yield* Effect.die(requests);
          yield* reply(forS2, text("S2 done"));
          const s2 = yield* until(S2, runEnds(1));
          const s1Meanwhile = (yield* readAll(S1)).map(({ kind }) => kind);
          yield* reply(forS1, text("S1 done"));
          return { s2, s1Meanwhile, s1: yield* until(S1, runEnds(1)) };
        }),
      );
      expect(seen.s1Meanwhile).toStrictEqual(["model", "input", "run-start"]);
      for (const [entries, said] of [
        [seen.s1, "S1 done"],
        [seen.s2, "S2 done"],
      ] as const)
        expect(entries.slice(-2).map(({ data }) => data)).toStrictEqual([
          { ...text(said), seen: entries[2]?.seq },
          { _tag: "Done" },
        ]);
    }).pipe(Effect.scoped),
  );
});
