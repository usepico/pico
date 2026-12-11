import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@pico/kernel-api";
import { SessionId, TranscriptApi } from "@pico/plugin-transcript/api";
import { asChat, dataDir, inputId, S1 } from "../test/chat.ts";

const { create, session, send, read } = TranscriptApi.actions;
const remove = TranscriptApi.actions.delete;
const S3 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T3");

describe("a restart on the same data dir", () => {
  it.effect(
    "keeps sessions and entries, and the next send gets a seq above every seq issued before, a deleted session's included",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const before = yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w" });
            yield* Actions.call(create, { id: S3, cwd: "/tmp/gone" });
            yield* Actions.call(send, { session: S1, id: inputId(1), text: "kept" });
            const last = yield* Actions.call(send, { session: S3, id: inputId(2), text: "gone" });
            yield* Actions.call(remove, { session: S3 });
            return {
              entries: yield* Actions.call(read, { session: S1 }),
              last: last._tag === "Sent" ? last.seq : -1,
            };
          }),
        );
        const after = yield* asChat(
          dir,
          Effect.all({
            session: Actions.call(session, { session: S1 }),
            entries: Actions.call(read, { session: S1 }),
            next: Actions.call(send, { session: S1, id: inputId(3), text: "next" }),
          }),
        );
        expect(after.session).toStrictEqual({ id: S1, cwd: "/tmp/w" });
        expect(after.entries).toStrictEqual(before.entries);
        expect(after.next._tag === "Sent" && after.next.seq > before.last).toBe(true);
      }).pipe(Effect.scoped),
  );
});
