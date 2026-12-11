import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { asChat, dataDir } from "../test/chat.ts";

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
});
