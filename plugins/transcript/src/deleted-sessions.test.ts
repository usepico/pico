import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { Actions } from "@usepico/kernel-api";
import { TranscriptApi } from "@usepico/transcript/api";
import { asChat, dataDir, S1, S2, S9 } from "../test/chat.ts";

const { create } = TranscriptApi.actions;
const deletedSessions = TranscriptApi.actions["deleted-sessions"];

describe("deleted-sessions", () => {
  it.effect(
    "lists each deleted session once with the time its delete committed, and no session that was not deleted or never existed",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const seen = yield* asChat(
          dir,
          Effect.gen(function* () {
            const none = yield* Actions.call(deletedSessions, {});
            yield* Actions.call(create, { id: S1, cwd: "/tmp/one" });
            yield* Actions.call(create, { id: S2, cwd: "/tmp/two" });
            yield* TestClock.setTime(5_000);
            yield* Actions.call(TranscriptApi.actions.delete, { session: S1 });
            yield* Actions.call(TranscriptApi.actions.delete, { session: S1 });
            yield* Actions.call(TranscriptApi.actions.delete, { session: S9 });
            return { none, listed: yield* Actions.call(deletedSessions, {}) };
          }),
        );
        expect(seen.none).toStrictEqual([]);
        expect(seen.listed).toStrictEqual([{ id: S1, deletedAt: 5_000 }]);
      }).pipe(Effect.scoped),
  );
});
