import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { TranscriptApi } from "@usepico/transcript/api";
import { asChat, dataDir, S1, S2, S9, written } from "../test/chat.ts";

const { create, newest } = TranscriptApi.actions;

describe("newest", () => {
  it.effect(
    "answers each session's newest entry of each kind, in the order of sessions and kinds, leaves out what does not exist, and gives the head of the same moment",
    () =>
      Effect.gen(function* () {
        const answer = yield* asChat(
          yield* dataDir,
          Effect.gen(function* () {
            for (const id of [S1, S2]) yield* Actions.call(create, { id, cwd: "/tmp/w" });
            yield* written(S1, [
              { kind: "input", data: "a1" },
              { kind: "run-end", data: "e1" },
              { kind: "input", data: "a2" },
            ]);
            yield* written(S2, [{ kind: "run-end", data: "e2" }]);
            const [last] = yield* written(S1, [{ kind: "x", data: "unwanted" }]);
            const got = yield* Actions.call(newest, {
              sessions: [S2, S9, S1],
              kinds: ["run-end", "input", "missing"],
            });
            return { got, last };
          }),
        );
        expect(
          answer.got.entries.map(({ session, kind, data }) => [session, kind, data]),
        ).toStrictEqual([
          [S2, "run-end", "e2"],
          [S1, "run-end", "e1"],
          [S1, "input", "a2"],
        ]);
        expect(answer.got.head).toBe(answer.last);
      }).pipe(Effect.scoped),
  );
});
