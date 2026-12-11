import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { Actions } from "@pico/kernel-api";
import { type SessionId, TranscriptApi } from "@pico/plugin-transcript/api";
import { asChat, dataDir, inputId, S1 } from "../test/chat.ts";

const { create, send, read } = TranscriptApi.actions;

const sendMany = (count: number) =>
  Effect.forEach(
    Array.from({ length: count }, (_, n) => n + 1),
    (n) =>
      Effect.flatMap(Actions.call(send, { session: S1, id: inputId(n), text: `${n}` }), (sent) =>
        sent._tag === "Sent" ? Effect.succeed(sent.seq) : Effect.die(sent),
      ),
  );

const seqsOf = (entries: ReadonlyArray<{ readonly seq: number }>) => entries.map(({ seq }) => seq);

describe("read", () => {
  it.effect(
    "takes after and before as exclusive bounds, and with order desc and a limit answers the newest first",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const { seqs, between, newest } = yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w" });
            const seqs = yield* sendMany(5);
            const [, s2, , , s5] = seqs;
            if (s2 === undefined || s5 === undefined)
              return yield* Effect.die("five sends, five seqs");
            return {
              seqs,
              between: yield* Actions.call(read, { session: S1, after: s2, before: s5 }),
              newest: yield* Actions.call(read, { session: S1, order: "desc", limit: 2 }),
            };
          }),
        );
        const [, , s3, s4, s5] = seqs;
        expect(seqsOf(between)).toStrictEqual([s3, s4]);
        expect(seqsOf(newest)).toStrictEqual([s5, s4]);
      }).pipe(Effect.scoped),
  );

  it.effect("answers the oldest 100 entries, oldest first, when given no bounds", () =>
    Effect.gen(function* () {
      const dir = yield* dataDir;
      const { seqs, all } = yield* asChat(
        dir,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w" });
          return {
            seqs: yield* sendMany(101),
            all: yield* Actions.call(read, { session: S1 }),
          };
        }),
      );
      expect(seqsOf(all)).toStrictEqual(seqs.slice(0, 100));
    }).pipe(Effect.scoped),
  );

  it.effect("rejects a limit below 1 and a session id that is not a ULID as invalid", () =>
    Effect.gen(function* () {
      const dir = yield* dataDir;
      const reasons = yield* asChat(
        dir,
        Effect.forEach(
          [{ session: S1, limit: 0 }, { session: S1, limit: -1 }, { session: "S1" as SessionId }],
          (input) =>
            Effect.map(Effect.exit(Actions.call(read, input)), (exit) =>
              Exit.isFailure(exit)
                ? Cause.findErrorOption(exit.cause).pipe((error) =>
                    error._tag === "Some" ? error.value.reason._tag : "a defect",
                  )
                : "read",
            ),
        ),
      );
      expect(reasons).toStrictEqual(["Invalid", "Invalid", "Invalid"]);
    }).pipe(Effect.scoped),
  );
});
