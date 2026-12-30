import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PlatformError from "effect/PlatformError";
import { store } from "@usepico/shell/commands";
import { tempDir } from "@usepico/kernel/testing";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";

const gone = (method: string) =>
  PlatformError.systemError({ _tag: "NotFound", module: "FileSystem", method });

const vanishing = Layer.effect(
  FileSystem.FileSystem,
  Effect.map(FileSystem.FileSystem, (fs) => ({
    ...fs,
    stat: (path: string) => (path.endsWith("/out") ? Effect.fail(gone("stat")) : fs.stat(path)),
  })),
).pipe(Layer.provide(BunFileSystem.layer));

describe("the end of a command's output", () => {
  it.effect(
    "reads as empty, for the tail and for the window, when the file goes between the check and the read",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* Effect.flatMap(FileSystem.FileSystem, (fs) =>
          fs.writeFileString(`${dir}/out`, "some output\n"),
        ).pipe(Effect.provide(BunFileSystem.layer));
        const commands = store(dir);
        const seen = yield* Effect.all({
          tail: commands.tail(dir),
          window: commands.window(dir),
        }).pipe(Effect.provide(vanishing));
        expect(seen.tail).toStrictEqual({ text: "", cut: false });
        expect(seen.window.bytes).toHaveLength(0);
        expect(seen.window.fromStart).toBe(true);
      }).pipe(Effect.scoped),
  );

  it.effect("reads the whole of a short file and the end of a long one", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const fs = yield* FileSystem.FileSystem;
      yield* fs.writeFileString(`${dir}/out`, "short\n");
      const commands = store(dir);
      expect(yield* commands.tail(dir)).toStrictEqual({ text: "short\n", cut: false });
      yield* fs.writeFileString(`${dir}/out`, `${"x".repeat(30_000)}tail`);
      const cut = yield* commands.tail(dir);
      expect(cut.cut).toBe(true);
      expect(cut.text.endsWith("xtail")).toBe(true);
      expect(cut.text).toHaveLength(30_000);
    }).pipe(Effect.provide(BunFileSystem.layer), Effect.scoped),
  );
});
