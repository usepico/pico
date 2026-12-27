import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { CompletionApi } from "@usepico/completion/api";
import {
  create,
  fable,
  rejected,
  run,
  S1,
  text,
  usage,
  user,
  withKernel,
} from "../test/completion.ts";
import * as Fiber from "effect/Fiber";

describe("pico/completion/usage", () => {
  it.effect(
    "answers a record for each reply with its purpose, model and usage, none for a request that failed even after more failures than a page holds, and [] after the last",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* create();
          const ask = (purpose: string, answer: Parameters<typeof kit.answer>[0]) =>
            Effect.gen(function* () {
              const calling = yield* Effect.forkChild(
                run({ model: fable, messages: [user("hi")], purpose }),
              );
              yield* kit.answer(answer);
              yield* Fiber.join(calling);
            });
          for (let n = 0; n < 101; n += 1) yield* ask("aside", rejected("no"));
          const read = (after: string | null) =>
            Actions.call(CompletionApi.actions.usage, { after });
          expect(yield* read(null)).toStrictEqual([]);
          yield* ask("aside", text("one"));
          yield* ask("compaction", text("two"));
          const all = yield* read(null);
          expect(all).toMatchObject([
            { session: S1, cwd: "/tmp/w", purpose: "aside", model: fable, usage },
            { session: S1, cwd: "/tmp/w", purpose: "compaction", model: fable, usage },
          ]);
          expect(yield* read(all[0]?.id ?? null)).toStrictEqual([all[1]]);
          expect(yield* read(all[1]?.id ?? null)).toStrictEqual([]);
        }),
      ),
  );
});
