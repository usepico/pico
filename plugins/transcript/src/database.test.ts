import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import { Actions } from "@usepico/kernel-api";
import { Sqlite } from "@usepico/sqlite";
import { TranscriptApi } from "@usepico/transcript/api";
import { asChat, dataDir, S1, S2, written } from "../test/chat.ts";

describe("the transcript database", () => {
  it.effect("is transcript.db in the plugin's data dir, whatever that dir is named", () =>
    Effect.gen(function* () {
      const dir = yield* dataDir;
      yield* asChat(dir, Effect.void);
      const fs = yield* FileSystem.FileSystem;
      expect(dir.endsWith("/transcript")).toBe(false);
      expect(yield* fs.readDirectory(dir)).toContain("transcript.db");
    }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
  );

  it.effect("holds one entry per key in a session, even for a row inserted without write", () =>
    Effect.gen(function* () {
      const dir = yield* dataDir;
      yield* asChat(
        dir,
        Effect.gen(function* () {
          yield* Actions.call(TranscriptApi.actions.create, { id: S1, cwd: "/tmp/w" });
          yield* Actions.call(TranscriptApi.actions.create, { id: S2, cwd: "/tmp/w" });
          yield* written(S1, [{ kind: "input", key: "I1", data: 1 }]);
        }),
      );
      const sql = yield* Sqlite.open(`${dir}/transcript.db`, {});
      const insert = (session: string, key: string | null) => sql`
          INSERT INTO entries (session_id, kind, key, data, created_at)
          VALUES (${session}, 'input', ${key}, '1', 0)
        `;
      const again = yield* Effect.exit(insert(S1, "I1"));
      yield* insert(S2, "I1");
      yield* insert(S1, null);
      yield* insert(S1, null);
      expect(
        Exit.isFailure(again) && Cause.pretty(again.cause).includes("UNIQUE constraint failed"),
      ).toBe(true);
    }).pipe(Effect.scoped),
  );
});
