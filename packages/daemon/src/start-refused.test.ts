import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { PluginName } from "@usepico/kernel-api";
import { withoutUserPlugins, writeRefusal } from "@usepico/daemon/start-refused";

const home = Effect.flatMap(FileSystem.FileSystem, (fs) => fs.makeTempDirectoryScoped()).pipe(
  Effect.provide(BunFileSystem.layer),
);

const problem = (message: string) => ({
  plugins: [PluginName.make("pico/files")],
  message,
});

const general =
  "pico runs without user plugins because its start with them was refused; the problems are in logs/launcher.log.\nFix the problem, then run `pico restart` to try a normal start again.";

const reasonAfter = (dir: string) =>
  withoutUserPlugins(dir).pipe(Effect.provide(BunFileSystem.layer));

describe("the problems a refused start hands to the restricted start", () => {
  it.effect(
    "are the reason, one line each, with how to try again, and a newer refusal replaces them",
    () =>
      Effect.gen(function* () {
        const dir = yield* home;
        yield* writeRefusal(dir, [problem("a is wrong"), problem("b is wrong\nbecause of c")]).pipe(
          Effect.provide(BunFileSystem.layer),
        );
        expect(yield* reasonAfter(dir)).toBe(
          [
            "pico runs without user plugins because its start with them was refused:",
            "- a is wrong",
            "- b is wrong",
            "  because of c",
            "Fix the problem, then run `pico restart` to try a normal start again.",
          ].join("\n"),
        );
        yield* writeRefusal(dir, [problem("d is wrong")]).pipe(Effect.provide(BunFileSystem.layer));
        expect(yield* reasonAfter(dir)).toContain("- d is wrong");
        expect(yield* reasonAfter(dir)).not.toContain("a is wrong");
      }).pipe(Effect.scoped),
  );

  it.effect("give the general reason when there is no file, or it is not readable", () =>
    Effect.gen(function* () {
      const dir = yield* home;
      expect(yield* reasonAfter(dir)).toBe(general);
      const fs = yield* FileSystem.FileSystem;
      yield* fs.makeDirectory(`${dir}/state`);
      yield* fs.writeFileString(`${dir}/state/start-refused.json`, '{ "problems": [1] }');
      expect(yield* reasonAfter(dir)).toBe(general);
    }).pipe(Effect.provide(BunFileSystem.layer), Effect.scoped),
  );

  it.effect("never show an older refusal's problems when the newer one cannot be written", () =>
    Effect.gen(function* () {
      const dir = yield* home;
      const fs = yield* FileSystem.FileSystem;
      yield* writeRefusal(dir, [problem("old problem")]);
      expect(yield* reasonAfter(dir)).toContain("old problem");
      yield* fs.makeDirectory(`${dir}/state/start-refused.json.${process.pid}`);
      yield* writeRefusal(dir, [problem("new problem")]);
      expect(yield* reasonAfter(dir)).toBe(general);
    }).pipe(Effect.provide(BunFileSystem.layer), Effect.scoped),
  );
});
