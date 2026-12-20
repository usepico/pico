import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { type ActionFailed, Actions } from "@usepico/kernel-api";
import { Version } from "@usepico/memory/api";
import {
  create,
  forget,
  notice,
  noticeIn,
  read,
  render,
  S1,
  S2,
  withMemory,
  write,
} from "../test/memory.ts";

// The code and message of a call that should fail.
const failureOf = <A, R>(call: Effect.Effect<A, ActionFailed, R>) =>
  Effect.flatMap(Effect.result(call), (result) =>
    result._tag === "Failure"
      ? Effect.succeed({ reason: result.failure.reason._tag, message: result.failure.message })
      : Effect.die("the call succeeded"),
  );

// 2731 three-byte characters: 8193 bytes in UTF-8 in 2731 characters.
const over = "索".repeat(2731);
// 8192 bytes in UTF-8.
const atCap = `${"索".repeat(2730)}xx`;
// 256 bytes in UTF-8, and one more.
const longestKey = `k/${"索".repeat(84)}xx`;
const longKey = `${longestKey}x`;
// 1024 bytes in UTF-8, and one more.
const longestSummary = `${"索".repeat(341)}x`;
const longSummary = `${longestSummary}x`;

describe("memory_write, memory_forget and memory_read", () => {
  it.effect(
    "refuse as invalid a body over 8192 bytes in UTF-8, a key over 256, a summary over 1024, and a key or summary that is empty or holds a line break of any kind, writing no version; keep a body of 8192 bytes, which memory_read shows and the notice marks",
    () =>
      Effect.gen(function* () {
        const value = yield* withMemory(() =>
          Effect.gen(function* () {
            yield* create();
            const at = (input: Partial<typeof write.input.Type>) =>
              failureOf(
                Actions.call(write, {
                  session: S1,
                  key: "finding/lru",
                  summary: "the cap",
                  ...input,
                }),
              );
            const refused = [
              yield* at({ body: over }),
              yield* at({ key: "" }),
              yield* at({ key: "finding\nlru" }),
              yield* at({ summary: "" }),
              yield* at({ summary: "the cap\r" }),
              yield* at({ key: "finding\u2028lru" }),
              yield* at({ summary: "the\u2029cap" }),
              yield* at({ key: longKey }),
              yield* at({ summary: longSummary }),
            ].map(({ reason }) => reason);
            const none = yield* failureOf(
              Actions.call(read, { session: S1, version: Version.make(1) }),
            );
            const { version } = yield* Actions.call(write, {
              session: S1,
              key: "finding/lru",
              summary: "policy.ts sets the cap that lru.ts enforces",
              body: atCap,
            });
            return {
              refused,
              none,
              version,
              read: yield* Actions.call(read, { session: S1, version }),
              notice: noticeIn((yield* render()).messages),
            };
          }),
        );
        expect(value).toStrictEqual({
          refused: Array.from({ length: 9 }, () => "Invalid"),
          none: { reason: "Failed", message: "this session has no memory version 1" },
          version: 1,
          read: {
            key: "finding/lru",
            summary: "policy.ts sets the cap that lru.ts enforces",
            body: atCap,
          },
          notice: notice(
            "finding/lru #1 (this run): policy.ts sets the cap that lru.ts enforces [body]",
          ),
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "read a version without a body as its key and summary, and fail for a version of another session and for a forget",
    () =>
      Effect.gen(function* () {
        const value = yield* withMemory(() =>
          Effect.gen(function* () {
            yield* create(S1);
            yield* create(S2);
            const { version: written } = yield* Actions.call(write, {
              session: S1,
              key: "status/daemon",
              summary: "daemon on abc",
            });
            const { version: forgot } = yield* Actions.call(forget, {
              session: S1,
              key: "status/daemon",
            });
            return {
              own: yield* Actions.call(read, { session: S1, version: written }),
              other: yield* failureOf(Actions.call(read, { session: S2, version: written })),
              forget: yield* failureOf(Actions.call(read, { session: S1, version: forgot })),
            };
          }),
        );
        expect(value).toStrictEqual({
          own: { key: "status/daemon", summary: "daemon on abc" },
          other: { reason: "Failed", message: "this session has no memory version 1" },
          forget: {
            reason: "Failed",
            message: "memory version 2 forgot status/daemon and holds no text",
          },
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "show an older entry in the notice beside a newer one at the largest key, summary and body",
    () =>
      Effect.gen(function* () {
        const value = yield* withMemory(() =>
          Effect.gen(function* () {
            yield* create();
            yield* Actions.call(write, {
              session: S1,
              key: "status/daemon",
              summary: "daemon on abc",
            });
            yield* Actions.call(write, {
              session: S1,
              key: longestKey,
              summary: longestSummary,
              body: atCap,
            });
            return noticeIn((yield* render()).messages);
          }),
        );
        expect(value).toBe(
          notice(
            `${longestKey} #2 (this run): ${longestSummary} [body]`,
            "status/daemon #1 (this run): daemon on abc",
          ),
        );
      }).pipe(Effect.scoped),
  );
});
