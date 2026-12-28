import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { Actions } from "@usepico/kernel-api";
import { TitlesApi } from "@usepico/titles/api";
import { TranscriptApi } from "@usepico/transcript/api";
import { client, made, S1, S2, scriptedModels, asTitles } from "../test/titles.ts";
import { subscribed } from "../test/lists.ts";

const set = (session: typeof S1, title: string) =>
  Actions.call(TitlesApi.actions.set, { session, title });

describe("pico/titles/set", () => {
  it.effect(
    "stores the title the caller gave, trimmed with each line break as one space, over the title of the first input, and keeps it",
    () =>
      Effect.gen(function* () {
        yield* asTitles(
          yield* scriptedModels,
          Effect.gen(function* () {
            const { next } = yield* subscribed;
            yield* made(S1);
            yield* client(S1, "Say ok", "acme/notes");
            yield* next([{ session: S1, title: "Say ok" }]);
            expect(yield* set(S1, " a\nb \r\n\r\n c\u2028d ")).toStrictEqual({
              _tag: "Set",
              title: "a b c d",
            });
            yield* next([{ session: S1, title: "a b c d" }]);
            expect(yield* set(S1, "another")).toStrictEqual({ _tag: "AlreadyTitled" });
            const { entries } = yield* Actions.call(TranscriptApi.actions.read, {
              session: S1,
              where: { _tag: "In", field: "kind", values: ["title"] },
            });
            expect(entries.map(({ data }) => data)).toStrictEqual([{ title: "a b c d" }]);
          }),
        );
      }).pipe(Effect.scoped),
  );

  it.effect("cuts a long title to 60 characters", () =>
    Effect.gen(function* () {
      yield* asTitles(
        yield* scriptedModels,
        Effect.gen(function* () {
          yield* made(S1);
          expect(yield* set(S1, "x".repeat(100))).toStrictEqual({
            _tag: "Set",
            title: "x".repeat(60),
          });
        }),
      );
    }).pipe(Effect.scoped),
  );

  it.effect("answers NoSession for a session that does not exist and refuses a blank title", () =>
    Effect.gen(function* () {
      yield* asTitles(
        yield* scriptedModels,
        Effect.gen(function* () {
          expect(yield* set(S2, "Find it")).toStrictEqual({ _tag: "NoSession" });
          yield* made(S1);
          expect(Exit.isFailure(yield* Effect.exit(set(S1, " \n ")))).toBe(true);
        }),
      );
    }).pipe(Effect.scoped),
  );
});
