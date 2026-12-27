import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { Actions, Decision, Hooks, KernelApi, Plugin } from "@usepico/kernel-api";
import { tempDir } from "@usepico/kernel/testing";
import { LoopApi } from "@usepico/loop/api";
import { FoldApi } from "@usepico/fold/api";
import { Sqlite } from "@usepico/sqlite";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import { create, read, render, S1, S2, search, withLedger, write } from "../test/ledger.ts";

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

// The versions whose words the FTS index of the store in dir holds.
const indexedIn = (dir: string) =>
  Effect.scoped(
    Effect.flatMap(Sqlite.open(`${dir}/fold/ledger.db`, {}), (sql) =>
      Effect.orDie(
        Effect.map(
          sql<{ readonly rowid: number }>`SELECT rowid FROM ledger_words ORDER BY rowid`,
          (rows) => rows.map(({ rowid }) => rowid),
        ),
      ),
    ),
  );

// The versions the ledger_shown table of the store in dir holds.
const shownIn = (dir: string) =>
  Effect.scoped(
    Effect.flatMap(Sqlite.open(`${dir}/fold/ledger.db`, {}), (sql) =>
      Effect.orDie(
        Effect.map(
          sql<{ readonly version: number }>`SELECT version FROM ledger_shown ORDER BY version`,
          (rows) => rows.map(({ version }) => version),
        ),
      ),
    ),
  );

// The sessions whose latest request's view the ledger_views table of the store in dir holds.
const viewsIn = (dir: string) =>
  Effect.scoped(
    Effect.flatMap(Sqlite.open(`${dir}/fold/ledger.db`, {}), (sql) =>
      Effect.orDie(
        Effect.map(
          sql<{ readonly session: string }>`SELECT session FROM ledger_views ORDER BY session`,
          (rows) => rows.map(({ session }) => session),
        ),
      ),
    ),
  );

// What ledger_search answers session for query, without its text.
const found = (session: SessionId, query: string) =>
  Effect.map(Actions.call(search, { session, query }), ({ hits, total }) => ({
    total,
    hits: hits.map(({ version, session: of }) => ({ version, session: of })),
  }));

describe("a deleted session", () => {
  it.effect(
    "is no longer found by ledger_search, which counts only the versions of live sessions, and leaves no word in the index",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const value = yield* withLedger(
          () =>
            Effect.gen(function* () {
              yield* create(S1);
              yield* create(S2);
              const entry = { key: "status/daemon", summary: "daemon on abc" };
              yield* Actions.call(write, { session: S1, ...entry });
              yield* Actions.call(write, { session: S2, ...entry });
              yield* render(S1);
              yield* render(S2);
              const before = yield* found(S2, "abc");
              yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
              yield* Actions.call(LoopApi.actions.delete, { session: S1 });
              return { before, after: yield* found(S2, "abc") };
            }),
          { dir },
        );
        expect({
          ...value,
          indexed: yield* indexedIn(dir),
          shown: yield* shownIn(dir),
          views: yield* viewsIn(dir),
        }).toStrictEqual({
          before: {
            total: 2,
            hits: [
              { version: 2, session: S2 },
              { version: 1, session: S1 },
            ],
          },
          after: { total: 1, hits: [{ version: 2, session: S2 }] },
          indexed: [2],
          shown: [2],
          views: [S2],
        });
      }).pipe(Effect.scoped),
  );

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
              yield* create(S3);
              yield* Actions.call(LoopApi.actions.archive, { session: S3, archived: true });
              const empty = yield* Actions.call(LoopApi.actions.delete, { session: S3 });
              return {
                deleted: [deleted._tag, empty._tag],
                gone: read1._tag === "Failure" ? read1.failure.message : "read",
                kept: yield* Actions.call(read, { session: S2, ...kept }),
              };
            }),
          { dir },
        );
        expect({ ...value, sessions: yield* sessionsIn(dir) }).toStrictEqual({
          deleted: ["Deleted", "Deleted"],
          gone: "no ledger version 1",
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
              const written = {
                gone: yield* Actions.call(write, {
                  session: S1,
                  ...entry,
                  summary: "daemon on xyz",
                }),
                kept: yield* Actions.call(write, { session: S2, ...entry }),
              };
              yield* render(S1);
              yield* render(S2);
              return written;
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
        const swept = {
          sessions: yield* sessionsIn(dir),
          indexed: yield* indexedIn(dir),
          shown: yield* shownIn(dir),
          views: yield* viewsIn(dir),
        };
        const searched = yield* withLedger(() => found(S2, "xyz"), { dir });
        expect({ deleted: deleted._tag, ...value, found: searched, ...swept }).toStrictEqual({
          deleted: "Deleted",
          gone: "no ledger version 1",
          kept: entry,
          found: { total: 0, hits: [] },
          sessions: [S2],
          indexed: [2],
          shown: [2],
          views: [S2],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "deleted while pico/fold was off with no ledger version has the view of its latest request removed when pico/fold starts again",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* withLedger(
          () =>
            Effect.gen(function* () {
              yield* create(S1);
              yield* render(S1);
            }),
          { dir },
        );
        const before = yield* viewsIn(dir);
        yield* withLedger(
          () =>
            Effect.gen(function* () {
              yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
              yield* Actions.call(LoopApi.actions.delete, { session: S1 });
            }),
          { dir, fold: false },
        );
        yield* withLedger(() => Effect.void, { dir });
        expect({ before, after: yield* viewsIn(dir) }).toStrictEqual({ before: [S1], after: [] });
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

// Writes a version of S1 that a request of S1 shows, then deletes S1 while pico/fold is off.
const deletedWhileOff = (dir: string) =>
  Effect.gen(function* () {
    const written = yield* withLedger(
      () =>
        Effect.gen(function* () {
          yield* create(S1);
          const version = yield* Actions.call(write, {
            session: S1,
            key: "status/daemon",
            summary: "daemon on abc",
          });
          yield* render(S1);
          return version;
        }),
      { dir },
    );
    yield* withLedger(
      () =>
        Effect.gen(function* () {
          yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
          yield* Actions.call(LoopApi.actions.delete, { session: S1 });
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
        () =>
          Effect.gen(function* () {
            yield* create(S2);
            return [
              yield* failureOf(Actions.call(read, { session: S1, ...written })),
              yield* failureOf(Actions.call(read, { session: S2, ...written })),
            ];
          }),
        { dir, plugins: [["no-list", listBlocked]] },
      );
      expect({ value, sessions: yield* sessionsIn(dir) }).toStrictEqual({
        value: ["no ledger version 1", "no ledger version 1"],
        sessions: [S1],
      });
    }).pipe(Effect.scoped),
  );
});

describe("ledger_search, for a session deleted while pico/fold was off", () => {
  it.effect("finds none of its versions when the start-up sweep fails, and drops their words", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* deletedWhileOff(dir);
      const value = yield* withLedger(() => found(S2, "abc"), {
        dir,
        plugins: [["no-list", listBlocked]],
      });
      expect({ value, indexed: yield* indexedIn(dir) }).toStrictEqual({
        value: { total: 0, hits: [] },
        indexed: [],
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

// After pico/fold's deleted handler and before pico/transcript deletes the session, writes a ledger version
// of the session and keeps pico/fold's answer.
const answers: Array<string> = [];
const writesInDelete = Plugin.define(Plugin.api("acme/write-in-delete", {}), {
  requires: [FoldApi, LoopApi],
  setup: () =>
    Hooks.on(
      LoopApi.hooks.deleted,
      (deleted) =>
        Effect.map(
          Effect.result(
            Actions.call(FoldApi.actions.write, {
              session: deleted.session,
              key: "status/late",
              summary: "late text",
            }),
          ),
          (result) => {
            answers.push(result._tag === "Failure" ? result.failure.message : "written");
            return deleted;
          },
        ),
      { stage: "filter" },
    ),
});

describe("a write made while its session is being deleted", () => {
  it.effect("is refused, so its text is not kept until the next start", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* withLedger(
        () =>
          Effect.gen(function* () {
            yield* create(S1);
            yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
            yield* Actions.call(LoopApi.actions.delete, { session: S1 });
          }),
        { dir, plugins: [["write-in-delete", writesInDelete]] },
      );
      expect(answers).toStrictEqual([`no session has the id ${S1}`]);
      expect(yield* sessionsIn(dir)).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "is refused when it passed its check of the session before the delete began and its read of the transcript ends after the deleted handler ran, so its text is not kept",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const held = {
          on: false,
          gate: Deferred.makeUnsafe<void>(),
          entered: Deferred.makeUnsafe<void>(),
        };
        const holdingRead = Plugin.define(Plugin.api("acme/hold-read", {}), {
          setup: () =>
            Hooks.on(
              KernelApi.hooks["action-call"],
              (value) =>
                Effect.gen(function* () {
                  const { action, by } = value.call;
                  if (held.on && by === "pico/fold" && action === TranscriptApi.actions.read.name) {
                    held.on = false;
                    yield* Deferred.succeed(held.entered, undefined);
                    yield* Deferred.await(held.gate);
                  }
                  if (action === TranscriptApi.actions.delete.name) {
                    yield* Deferred.succeed(held.gate, undefined);
                    yield* Effect.repeat(Effect.yieldNow, { times: 200 });
                  }
                  return value;
                }),
              { stage: "init" },
            ),
        });
        const message = yield* withLedger(
          () =>
            Effect.gen(function* () {
              yield* create(S1);
              held.on = true;
              const writing = yield* Effect.forkChild(
                Effect.result(
                  Actions.call(write, { session: S1, key: "status/late", summary: "late text" }),
                ),
              );
              yield* Deferred.await(held.entered);
              yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
              yield* Actions.call(LoopApi.actions.delete, { session: S1 });
              const result = yield* Fiber.join(writing);
              return result._tag === "Failure" ? result.failure.message : "written";
            }),
          { dir, plugins: [["hold-read", holdingRead]] },
        );
        expect(message).toBe(`no session has the id ${S1}`);
        expect(yield* sessionsIn(dir)).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );
});
