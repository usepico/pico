import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { TranscriptApi } from "@usepico/transcript/api";
import { asChat, dataDir, S1, S2, written } from "../test/chat.ts";

const { create, delete: remove, head } = TranscriptApi.actions;

describe("head", () => {
  it.effect(
    "is 0 without entries, then the newest seq of any session, and does not go back when that session is deleted",
    () =>
      Effect.gen(function* () {
        const answers = yield* asChat(
          yield* dataDir,
          Effect.gen(function* () {
            const none = yield* Actions.call(head, {});
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w" });
            yield* Actions.call(create, { id: S2, cwd: "/tmp/w" });
            const [first] = yield* written(S1, [{ kind: "input", data: "a" }]);
            const [second] = yield* written(S2, [{ kind: "input", data: "b" }]);
            const both = yield* Actions.call(head, {});
            yield* Actions.call(remove, { session: S2 });
            const [next] = yield* written(S1, [{ kind: "input", data: "c" }]);
            return { none, first, second, both, next, after: yield* Actions.call(head, {}) };
          }),
        );
        expect(answers.none).toBe(0);
        expect(answers.both).toBe(answers.second);
        expect(answers.second).toBeGreaterThan(answers.first ?? Number.POSITIVE_INFINITY);
        expect(answers.next).toBeGreaterThan(answers.second ?? Number.POSITIVE_INFINITY);
        expect(answers.after).toBe(answers.next);
      }).pipe(Effect.scoped),
  );
});
