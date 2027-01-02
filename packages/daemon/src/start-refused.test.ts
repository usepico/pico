import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as FileSystem from "effect/FileSystem";
import * as Host from "@usepico/host";
import { PluginName } from "@usepico/kernel-api";
import { refuseConfig, writeRefusal } from "@usepico/daemon/start-refused";

const home = Effect.flatMap(FileSystem.FileSystem, (fs) => fs.makeTempDirectoryScoped()).pipe(
  Effect.provide(BunFileSystem.layer),
);

const problem = (message: string) => ({
  plugins: [PluginName.make("pico/files-tools")],
  message,
});

const messagesIn = (dir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const text = yield* fs.readFileString(`${dir}/state/start-refused.json`);
    const { problems } = yield* Schema.decodeUnknownEffect(
      Schema.fromJsonString(
        Schema.Struct({ problems: Schema.Array(Schema.Struct({ message: Schema.String })) }),
      ),
    )(text);
    return problems.map(({ message }) => message);
  });

describe("the problems a refused start leaves for pico-launcher", () => {
  it.effect("are the messages of the start, and a newer refusal replaces them", () =>
    Effect.gen(function* () {
      const dir = yield* home;
      yield* writeRefusal(dir, [problem("a is wrong"), problem("b is wrong\nbecause of c")]).pipe(
        Effect.provide(BunFileSystem.layer),
      );
      expect(yield* messagesIn(dir).pipe(Effect.provide(BunFileSystem.layer))).toEqual([
        "a is wrong",
        "b is wrong\nbecause of c",
      ]);
      yield* writeRefusal(dir, [problem("d is wrong")]).pipe(Effect.provide(BunFileSystem.layer));
      expect(yield* messagesIn(dir).pipe(Effect.provide(BunFileSystem.layer))).toEqual([
        "d is wrong",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("replace an older refusal even when the state directory takes no new file", () =>
    Effect.gen(function* () {
      const dir = yield* home;
      const fs = yield* FileSystem.FileSystem;
      yield* writeRefusal(dir, [problem("old problem")]);
      yield* fs.chmod(`${dir}/state`, 0o555);
      yield* writeRefusal(dir, [problem("new problem")]);
      yield* fs.chmod(`${dir}/state`, 0o755);
      expect(yield* messagesIn(dir)).toEqual(["new problem"]);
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
        expect(yield* messagesIn(dir)).toEqual(["b is wrong"]);
      }).pipe(Effect.provide(BunFileSystem.layer), Effect.scoped),
  );
});

describe("a pico.toml that a start cannot accept", () => {
  it.effect(
    "refuses the start with the file and the problem, in the file pico-launcher reads",
    () =>
      Effect.gen(function* () {
        const dir = yield* home;
        const refused = yield* refuseConfig(dir)(
          new Host.BadConfig({ file: `${dir}/user/pico.toml`, message: "Expected ']' at line 1" }),
        ).pipe(Effect.flip, Effect.provide(BunFileSystem.layer));
        expect(refused).toBeInstanceOf(Host.StartRefused);
        expect(yield* messagesIn(dir).pipe(Effect.provide(BunFileSystem.layer))).toEqual([
          `${dir}/user/pico.toml: Expected ']' at line 1`,
        ]);
      }).pipe(Effect.scoped),
  );
});
