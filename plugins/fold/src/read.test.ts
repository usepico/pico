import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { type ActionFailed, Actions } from "@usepico/kernel-api";
import { Version } from "@usepico/fold/api";
import {
  create,
  inShanghai,
  invalidate,
  notice,
  noticeIn,
  read,
  render,
  S1,
  S2,
  withLedger,
  write,
} from "../test/ledger.ts";

inShanghai();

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

describe("ledger_write, ledger_invalidate and ledger_read", () => {
  it.effect(
    "refuse as invalid a body over 8192 bytes in UTF-8, a key over 256, a summary over 1024, and a key or summary that is empty or holds a line break of any kind, writing no version; keep a body of 8192 bytes, which ledger_read shows and the notice marks",
    () =>
      Effect.gen(function* () {
        const value = yield* withLedger(() =>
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
          none: { reason: "Failed", message: "no ledger version 1" },
          version: 1,
          read: {
            key: "finding/lru",
            summary: "policy.ts sets the cap that lru.ts enforces",
            body: atCap,
          },
          notice: notice(
            "finding/lru #1 (1970-01-01T08:00:00+08:00): policy.ts sets the cap that lru.ts enforces [body]",
          ),
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "read a version without a body as its key and summary, a version of a session created before the reader's also with that session, and fail for an invalidation",
    () =>
      Effect.gen(function* () {
        const value = yield* withLedger(() =>
          Effect.gen(function* () {
            yield* create(S1);
            const { version: written } = yield* Actions.call(write, {
              session: S1,
              key: "status/daemon",
              summary: "daemon on abc",
            });
            const { version: invalidated } = yield* Actions.call(invalidate, {
              session: S1,
              key: "status/daemon",
            });
            yield* create(S2);
            return {
              own: yield* Actions.call(read, { session: S1, version: written }),
              other: yield* Actions.call(read, { session: S2, version: written }),
              invalidate: yield* failureOf(
                Actions.call(read, { session: S1, version: invalidated }),
              ),
            };
          }),
        );
        expect(value).toStrictEqual({
          own: { key: "status/daemon", summary: "daemon on abc" },
          other: { key: "status/daemon", summary: "daemon on abc", session: S1 },
          invalidate: {
            reason: "Failed",
            message: "ledger version 2 invalidated status/daemon and holds no text",
          },
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "show an older entry in the notice beside a newer one at the largest key, summary and body",
    () =>
      Effect.gen(function* () {
        const value = yield* withLedger(() =>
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
            `${longestKey} #2 (1970-01-01T08:00:00+08:00): ${longestSummary} [body]`,
            "status/daemon #1 (1970-01-01T08:00:00+08:00): daemon on abc",
          ),
        );
      }).pipe(Effect.scoped),
  );
});
