import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { TranscriptApi } from "@usepico/transcript/api";
import { asChat, dataDir, S1, S2, S9, written } from "../test/chat.ts";

const { create, first } = TranscriptApi.actions;

describe("first", () => {
  it.effect(
    "answers the oldest entry of the kind of each session given that has one, in the order given",
    () =>
      Effect.gen(function* () {
        const answers = yield* asChat(
          yield* dataDir,
          Effect.gen(function* () {
            for (const id of [S1, S2]) yield* Actions.call(create, { id, cwd: "/tmp/w" });
            yield* written(S1, [
              { kind: "model", data: "m" },
              { kind: "input", key: "a", data: "one" },
            ]);
            yield* written(S2, [{ kind: "input", data: { text: "two" } }]);
            yield* written(S1, [{ kind: "input", data: "later" }]);
            const of = (kind: string, ...sessions: ReadonlyArray<typeof S1>) =>
              Effect.map(Actions.call(first, { sessions, kind }), (entries) =>
                entries.map(({ session, key, data }) => ({ session, key, data })),
              );
            return [
              yield* of("input", S2, S9, S1),
              yield* of("model", S1, S2),
              yield* of("input", S1),
              yield* of("input"),
            ];
          }),
        );
        const one = { session: S1, key: "a", data: "one" };
        expect(answers).toStrictEqual([
          [{ session: S2, key: null, data: { text: "two" } }, one],
          [{ session: S1, key: null, data: "m" }],
          [one],
          [],
        ]);
      }).pipe(Effect.scoped),
  );
});
