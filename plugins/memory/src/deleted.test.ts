import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { tempDir } from "@usepico/kernel/testing";
import { LoopApi } from "@usepico/loop/api";
import { Sqlite } from "@usepico/sqlite";
import { create, read, S1, S2, withMemory, write } from "../test/memory.ts";

// The sessions whose memory versions the store in dir holds.
const sessionsIn = (dir: string) =>
  Effect.scoped(
    Effect.flatMap(Sqlite.open(`${dir}/memory/memory.db`, {}), (sql) =>
      Effect.orDie(
        Effect.map(
          sql<{ readonly session: string }>`SELECT DISTINCT session FROM memory_versions`,
          (rows) => rows.map(({ session }) => session),
        ),
      ),
    ),
  );

describe("a deleted session", () => {
  it.effect(
    "has its memory versions removed, and a delete with none left succeeds; another session keeps its own",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const value = yield* withMemory(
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
          gone: "this session has no memory version 1",
          kept: { key: "status/daemon", summary: "daemon on abc" },
          sessions: [S2],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "deleted while pico/memory was off has its memory versions removed when pico/memory starts again; another session keeps its own",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const entry = { key: "status/daemon", summary: "daemon on abc" };
        const { gone, kept } = yield* withMemory(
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
        const deleted = yield* withMemory(
          () =>
            Effect.gen(function* () {
              yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
              return yield* Actions.call(LoopApi.actions.delete, { session: S1 });
            }),
          { dir, memory: false },
        );
        const value = yield* withMemory(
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
            gone: "this session has no memory version 1",
            kept: entry,
            sessions: [S2],
          },
        );
      }).pipe(Effect.scoped),
  );
});
