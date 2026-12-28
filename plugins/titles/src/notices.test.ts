import { describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { create, said, subscribed } from "../test/lists.ts";
import { asTitles, S1, scriptedModels } from "../test/titles.ts";

describe("titles", () => {
  it.effect(
    "titles a session by the input after its notices, which the list reads once it has no title",
    () =>
      Effect.gen(function* () {
        yield* asTitles(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* create(S1);
            yield* said(S1, "Job 7 is done", true);
            yield* said(S1, "Job 8 is done", true);
            yield* said(S1, "Fix the login");
            const { next } = yield* subscribed;
            yield* next([{ session: S1, title: "Fix the login" }]);
          }),
        );
      }).pipe(Effect.scoped),
  );
});
