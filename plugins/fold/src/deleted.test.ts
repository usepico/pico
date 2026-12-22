import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions, Decision, Hooks, KernelApi, Plugin } from "@usepico/kernel-api";
import { tempDir } from "@usepico/kernel/testing";
import { LoopApi } from "@usepico/loop/api";
import { FoldApi } from "@usepico/fold/api";
import { Sqlite } from "@usepico/sqlite";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import { create, noticeIn, read, render, S1, S2, withLedger, write } from "../test/ledger.ts";

const S3 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TV");

// The sessions whose ledger versions the store in dir holds.
const sessionsIn = (dir: string) =>
  Effect.scoped(
    Effect.flatMap(Sqlite.open(`${dir}/fold/ledger.db`, {}), (sql) =>
      Effect.orDie(
        Effect.map(
          sql<{
            readonly session: string;
          }>`SELECT DISTINCT session FROM ledger_versions ORDER BY session`,
          (rows) => rows.map(({ session }) => session),
        ),
      ),
    ),
  );

describe("a deleted session", () => {
  it.effect(
    "has its ledger versions removed, and a delete with none left succeeds; another session keeps its own",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const value = yield* withLedger(
          () =>
            Effect.gen(function* () {
              yield* create(S1);
              yield* create(S2);
              const entry = { key: "status/daemon", summary: "daemon on abc" };
              const gone = yield* Actions.call(write, { session: S1, ...entry });
              const kept = yield* Actions.call(write, { session: S2, ...entry });
              yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
              const deleted = yield* Actions.call(LoopApi.actions.delete, { session: S1 });
              const read1 = yield* Effect.result(Actions.call(read, { session: S1, ...gone }));
              yield* create(S1);
              yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
              const again = yield* Actions.call(LoopApi.actions.delete, { session: S1 });
              return {
                deleted: [deleted._tag, again._tag],
                gone: read1._tag === "Failure" ? read1.failure.message : "read",
                kept: yield* Actions.call(read, { session: S2, ...kept }),
              };
            }),
          { dir },
        );
        expect({ ...value, sessions: yield* sessionsIn(dir) }).toStrictEqual({
          deleted: ["Deleted", "Deleted"],
          gone: "this session has no ledger version 1",
          kept: { key: "status/daemon", summary: "daemon on abc" },
          sessions: [S2],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "deleted while pico/fold was off has its ledger versions removed when pico/fold starts again; another session keeps its own",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const entry = { key: "status/daemon", summary: "daemon on abc" };
        const { gone, kept } = yield* withLedger(
          () =>
            Effect.gen(function* () {
              yield* create(S1);
              yield* create(S2);
              return {
                gone: yield* Actions.call(write, { session: S1, ...entry }),
                kept: yield* Actions.call(write, { session: S2, ...entry }),
              };
            }),
          { dir },
        );
        const deleted = yield* withLedger(
          () =>
            Effect.gen(function* () {
              yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
              return yield* Actions.call(LoopApi.actions.delete, { session: S1 });
            }),
          { dir, fold: false },
        );
        const value = yield* withLedger(
          () =>
            Effect.gen(function* () {
              const read1 = yield* Effect.result(Actions.call(read, { session: S1, ...gone }));
              return {
                gone: read1._tag === "Failure" ? read1.failure.message : "read",
                kept: yield* Actions.call(read, { session: S2, ...kept }),
              };
            }),
          { dir },
        );
        expect({ deleted: deleted._tag, ...value, sessions: yield* sessionsIn(dir) }).toStrictEqual(
          {
            deleted: "Deleted",
            gone: "this session has no ledger version 1",
            kept: entry,
            sessions: [S2],
          },
        );
      }).pipe(Effect.scoped),
  );
});

// Denies every call of pico/transcript/list.
const listBlocked = Plugin.define(Plugin.api("acme/no-list", {}), {
  setup: () =>
    Hooks.on(
      KernelApi.hooks["action-call"],
      (value) =>
        Effect.succeed(
          value.call.action === TranscriptApi.actions.list.name
            ? { call: value.call, decision: Decision.block("acme/no-list denies the list") }
            : value,
        ),
      { stage: "init" },
    ),
});

// Before the first call of pico/transcript/list, writes a ledger version of S3 and deletes S3
// through pico/transcript, which runs no deleted hook.
const writesBeforeList = Plugin.define(Plugin.api("acme/before-list", {}), {
  requires: [FoldApi, TranscriptApi],
  setup: () =>
    Effect.gen(function* () {
      let fired = false;
      yield* Hooks.on(
        KernelApi.hooks["action-call"],
        (value) =>
          Effect.gen(function* () {
            if (fired || value.call.action !== TranscriptApi.actions.list.name) return value;
            fired = true;
            yield* Actions.call(FoldApi.actions.write, {
              session: S3,
              key: "status/daemon",
              summary: "written during the sweep",
            });
            yield* Actions.call(TranscriptApi.actions.delete, { session: S3 });
            return value;
          }),
        { stage: "init" },
      );
    }),
});

// Writes a version of S1, then deletes S1 while pico/fold is off, and creates it again when recreate.
const deletedWhileOff = (dir: string, recreate = false) =>
  Effect.gen(function* () {
    const written = yield* withLedger(
      () =>
        Effect.gen(function* () {
          yield* create(S1);
          return yield* Actions.call(write, {
            session: S1,
            key: "status/daemon",
            summary: "daemon on abc",
          });
        }),
      { dir },
    );
    yield* withLedger(
      () =>
        Effect.gen(function* () {
          yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
          yield* Actions.call(LoopApi.actions.delete, { session: S1 });
          if (recreate) yield* create(S1);
        }),
      { dir, fold: false },
    );
    return written;
  });

const failureOf = <A, E extends { readonly message: string }, R>(call: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.result(call), (result) =>
    result._tag === "Failure" ? result.failure.message : "read",
  );

describe("a version of a session deleted while pico/fold was off", () => {
  it.effect("reads as not found when the start-up sweep fails", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const written = yield* deletedWhileOff(dir);
      const value = yield* withLedger(
        () => failureOf(Actions.call(read, { session: S1, ...written })),
        { dir, plugins: [["no-list", listBlocked]] },
      );
      expect({ value, sessions: yield* sessionsIn(dir) }).toStrictEqual({
        value: "this session has no ledger version 1",
        sessions: [S1],
      });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "reads as not found in a session created since under the same id, which shows no notice of it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const written = yield* deletedWhileOff(dir, true);
        const value = yield* withLedger(
          () =>
            Effect.gen(function* () {
              return {
                read: yield* failureOf(Actions.call(read, { session: S1, ...written })),
                notice: noticeIn((yield* render(S1)).messages),
              };
            }),
          { dir },
        );
        expect(value).toStrictEqual({
          read: "this session has no ledger version 1",
          notice: undefined,
        });
      }).pipe(Effect.scoped),
  );
});

describe("the start-up sweep", () => {
  it.effect(
    "keeps the versions written after it began, as it cannot tell them from those of a session created since it listed the sessions",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* withLedger(
          () =>
            Effect.gen(function* () {
              yield* create(S1);
              yield* create(S3);
              yield* Actions.call(write, { session: S1, key: "status/daemon", summary: "abc" });
            }),
          { dir },
        );
        yield* withLedger(() => Effect.void, {
          dir,
          plugins: [["before-list", writesBeforeList]],
        });
        expect(yield* sessionsIn(dir)).toStrictEqual([S1, S3]);
      }).pipe(Effect.scoped),
  );
});
