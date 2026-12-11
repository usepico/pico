import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@pico/kernel-api";
import { TranscriptApi } from "@pico/plugin-transcript/api";
import { asChat, dataDir, inputId, S1, S2, S9 } from "../test/chat.ts";

const { create, send, read } = TranscriptApi.actions;
const I1 = inputId(1);

describe("send", () => {
  it.effect(
    "appends an input from the calling plugin that read returns, and answers Duplicate with the first seq for its id again, appending nothing",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const { sent, again, entries } = yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w" });
            return {
              sent: yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" }),
              again: yield* Actions.call(send, { session: S1, id: I1, text: "another text" }),
              entries: yield* Actions.call(read, { session: S1 }),
            };
          }),
        );
        const seq = sent._tag === "Sent" ? sent.seq : undefined;
        expect(sent).toStrictEqual({ _tag: "Sent", seq: expect.any(Number) });
        expect(again).toStrictEqual({ _tag: "Duplicate", seq });
        expect(entries).toStrictEqual([
          {
            seq,
            session: S1,
            at: expect.any(Number),
            kind: "input",
            data: { id: I1, from: "test/chat", text: "打印机打印不了" },
          },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("answers Sent for an input id that another session already has", () =>
    Effect.gen(function* () {
      const dir = yield* dataDir;
      const { first, other, entries } = yield* asChat(
        dir,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w" });
          yield* Actions.call(create, { id: S2, cwd: "/tmp/w" });
          return {
            first: yield* Actions.call(send, { session: S1, id: I1, text: "in one" }),
            other: yield* Actions.call(send, { session: S2, id: I1, text: "in two" }),
            entries: yield* Actions.call(read, { session: S2 }),
          };
        }),
      );
      const seq = other._tag === "Sent" ? other.seq : undefined;
      expect(first).toStrictEqual({ _tag: "Sent", seq: expect.any(Number) });
      expect(other).toStrictEqual({ _tag: "Sent", seq: expect.any(Number) });
      expect(entries.map((entry) => [entry.seq, entry.data.text])).toStrictEqual([[seq, "in two"]]);
    }).pipe(Effect.scoped),
  );

  it.effect("answers NoSession for a session that does not exist", () =>
    Effect.gen(function* () {
      const dir = yield* dataDir;
      const answer = yield* asChat(dir, Actions.call(send, { session: S9, id: I1, text: "hello" }));
      expect(answer).toStrictEqual({ _tag: "NoSession" });
    }).pipe(Effect.scoped),
  );
});
