import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import { asChat, dataDir, S1, written } from "../test/chat.ts";

const { create, session, write, read } = TranscriptApi.actions;
const remove = TranscriptApi.actions.delete;
const S3 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T3");

describe("a restart on the same data dir", () => {
  it.effect(
    "keeps sessions and entries, and the next write gets a seq above every seq issued before, a deleted session's included, and a write of a key written before the restart answers Duplicate with that entry's seq",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const before = yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w" });
            yield* Actions.call(create, { id: S3, cwd: "/tmp/gone" });
            const [kept] = yield* written(S1, [{ kind: "input", key: "I1", data: "kept" }]);
            const [last] = yield* written(S3, [{ kind: "input", data: "gone" }]);
            yield* Actions.call(remove, { session: S3 });
            return { read: yield* Actions.call(read, { session: S1 }), kept, last: last ?? -1 };
          }),
        );
        const after = yield* asChat(
          dir,
          Effect.all({
            again: Actions.call(write, {
              session: S1,
              entries: [{ kind: "input", key: "I1", data: "after" }],
            }),
            session: Actions.call(session, { session: S1 }),
            read: Actions.call(read, { session: S1 }),
            next: Actions.call(write, { session: S1, entries: [{ kind: "input", data: "next" }] }),
          }),
        );
        expect(after.again).toStrictEqual({ _tag: "Duplicate", key: "I1", seq: before.kept });
        expect(after.session).toStrictEqual({ id: S1, cwd: "/tmp/w" });
        expect(after.read).toStrictEqual(before.read);
        expect(after.read).toStrictEqual({
          entries: [
            {
              seq: before.kept,
              session: S1,
              at: expect.any(Number),
              kind: "input",
              key: "I1",
              data: "kept",
            },
          ],
          last: before.kept,
        });
        expect(after.next._tag === "Written" && (after.next.seqs[0] ?? -1) > before.last).toBe(
          true,
        );
      }).pipe(Effect.scoped),
  );
});
