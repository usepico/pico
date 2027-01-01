import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Host from "@usepico/host";
import { PluginName } from "@usepico/kernel-api";
import { failureCode as exitCodeOf } from "@usepico/daemon/exit-code";
import { refuseConfig, restrictedReason, writeRefusal } from "@usepico/daemon/start-refused";

const home = Effect.flatMap(FileSystem.FileSystem, (fs) => fs.makeTempDirectoryScoped()).pipe(
  Effect.provide(BunFileSystem.layer),
);

const problem = (message: string) => ({
  plugins: [PluginName.make("pico/files-tools")],
  message,
});

const how =
  "Only the plugins needed to fix the problem are on, and pico.toml is not read. Fix the problem, then run `usepico restart` to try a normal start again.";

const general = `pico runs restricted because its normal start was refused; the problems are in logs/launcher.log.\n${how}`;

const reasonAfter = (dir: string) =>
  restrictedReason(dir).pipe(Effect.provide(BunFileSystem.layer));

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
            "pico runs restricted because its normal start was refused:",
            "- a is wrong",
            "- b is wrong",
            "  because of c",
            how,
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

  it.effect("replace an older refusal even when the state directory takes no new file", () =>
    Effect.gen(function* () {
      const dir = yield* home;
      const fs = yield* FileSystem.FileSystem;
      yield* writeRefusal(dir, [problem("old problem")]);
      yield* fs.chmod(`${dir}/state`, 0o555);
      yield* writeRefusal(dir, [problem("new problem")]);
      yield* fs.chmod(`${dir}/state`, 0o755);
      const reason = yield* reasonAfter(dir);
      expect(reason).toContain("new problem");
      expect(reason).not.toContain("old problem");
    }).pipe(Effect.provide(BunFileSystem.layer), Effect.scoped),
  );

  it.effect(
    "are readable and writable by the owner only, under a umask that takes owner bits, also when written in place over an older file",
    () =>
      Effect.gen(function* () {
        const dir = yield* home;
        const fs = yield* FileSystem.FileSystem;
        const file = `${dir}/state/start-refused.json`;
        yield* fs.makeDirectory(`${dir}/state`);
        const umask = process.umask(0o277);
        yield* writeRefusal(dir, [problem("a is wrong")]).pipe(
          Effect.ensuring(Effect.sync(() => process.umask(umask))),
        );
        expect((yield* fs.stat(file)).mode & 0o777).toBe(0o600);
        yield* fs.chmod(file, 0o644);
        yield* fs.chmod(`${dir}/state`, 0o555);
        yield* writeRefusal(dir, [problem("b is wrong")]);
        yield* fs.chmod(`${dir}/state`, 0o755);
        expect((yield* fs.stat(file)).mode & 0o777).toBe(0o600);
        expect(yield* reasonAfter(dir)).toContain("b is wrong");
      }).pipe(Effect.provide(BunFileSystem.layer), Effect.scoped),
  );
});

describe("a pico.toml that a start cannot accept", () => {
  it.effect(
    "refuses the start with the file and the problem, in the file the restricted start reads, and keeps the daemon's exit 79 for it",
    () =>
      Effect.gen(function* () {
        const dir = yield* home;
        const refused = yield* refuseConfig(dir)(
          new Host.BadConfig({ file: `${dir}/user/pico.toml`, message: "Expected ']' at line 1" }),
        ).pipe(Effect.flip, Effect.provide(BunFileSystem.layer));
        expect(refused).toBeInstanceOf(Host.StartRefused);
        expect(exitCodeOf(refused)).toBe(79);
        expect(yield* reasonAfter(dir)).toContain(
          `- ${dir}/user/pico.toml: Expected ']' at line 1`,
        );
      }).pipe(Effect.scoped),
  );
});
