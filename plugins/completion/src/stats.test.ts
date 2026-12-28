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

describe("pico/completion/requests", () => {
  it.effect(
    "answers a record for each request, replied or failed, with its purpose, model, usage or error tag and the session, and [] after the last",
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
          const read = (after: string | null) =>
            Actions.call(CompletionApi.actions.requests, { after });
          expect(yield* read(null)).toStrictEqual([]);
          yield* ask("aside", text("one"));
          yield* ask("compaction", rejected("no"));
          const all = yield* read(null);
          expect(all).toMatchObject([
            { session: S1, purpose: "aside", model: fable, usage, error: null },
            { session: S1, purpose: "compaction", model: fable, usage: null, error: "Rejected" },
          ]);
          expect(all.every(({ startedAt, at }) => startedAt !== null && startedAt <= at)).toBe(
            true,
          );
          expect(yield* read(all[0]?.id ?? null)).toStrictEqual([all[1]]);
          expect(yield* read(all[1]?.id ?? null)).toStrictEqual([]);
        }),
      ),
  );
});
