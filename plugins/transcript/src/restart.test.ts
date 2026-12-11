import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@pico/kernel-api";
import { SessionId, TranscriptApi } from "@pico/plugin-transcript/api";
import { asChat, dataDir, S1, written } from "../test/chat.ts";

const { create, session, write, read } = TranscriptApi.actions;
const remove = TranscriptApi.actions.delete;
const S3 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T3");

describe("a restart on the same data dir", () => {
  it.effect(
    "keeps sessions and entries, and the next write gets a seq above every seq issued before, a deleted session's included",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const before = yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w" });
            yield* Actions.call(create, { id: S3, cwd: "/tmp/gone" });
            yield* written(S1, [{ kind: "input", key: "I1", data: "kept" }]);
            const [last] = yield* written(S3, [{ kind: "input", data: "gone" }]);
            yield* Actions.call(remove, { session: S3 });
            return { read: yield* Actions.call(read, { session: S1 }), last: last ?? -1 };
          }),
        );
        const after = yield* asChat(
          dir,
          Effect.all({
            session: Actions.call(session, { session: S1 }),
            read: Actions.call(read, { session: S1 }),
            next: Actions.call(write, { session: S1, entries: [{ kind: "input", data: "next" }] }),
          }),
        );
        expect(after.session).toStrictEqual({ id: S1, cwd: "/tmp/w" });
        expect(after.read).toStrictEqual(before.read);
        expect(after.next._tag === "Written" && (after.next.seqs[0] ?? -1) > before.last).toBe(
          true,
        );
      }).pipe(Effect.scoped),
  );

  it.effect("answers Duplicate with the first seq for a key written before the restart", () =>
    Effect.gen(function* () {
      const dir = yield* dataDir;
      const [first] = yield* asChat(
        dir,
        Effect.andThen(
          Actions.call(create, { id: S1, cwd: "/tmp/w" }),
          written(S1, [{ kind: "input", key: "I1", data: "before" }]),
        ),
      );
      const again = yield* asChat(
        dir,
        Effect.all({
          write: Actions.call(write, {
            session: S1,
            entries: [{ kind: "input", key: "I1", data: "after" }],
          }),
          data: Effect.map(Actions.call(read, { session: S1 }), ({ entries }) =>
            entries.map(({ data }) => data),
          ),
        }),
      );
      expect(again).toStrictEqual({
        write: { _tag: "Duplicate", key: "I1", seq: first },
        data: ["before"],
      });
    }).pipe(Effect.scoped),
  );
});
