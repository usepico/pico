import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as Host from "@usepico/host";
import {
  counted,
  exists,
  plain,
  readFile,
  reportOf,
  requirer,
  statuses,
  tempHome,
  tomlFile,
  writeToml,
} from "../test/host.ts";

const on = { _tag: "On" } as const;
const off = (reason: string) => ({ _tag: "Off", reason }) as const;

const reportFor = (toml: string, plugins: ReadonlyArray<Host.HostPlugin>) =>
  Effect.gen(function* () {
    const home = yield* tempHome;
    yield* writeToml(home, toml);
    return { home, report: yield* reportOf(home, plugins) };
  });

describe("pico.toml", () => {
  it.effect(
    "turns off a plugin its table disables, creates no data dir for it, and the kernel turns off the plugins that require it; reportText prints one line per plugin sorted by package, then one line per warning, and pico.toml stays byte for byte as it was",
    () =>
      Effect.gen(function* () {
        const disabled = counted();
        const toml =
          '# mine\n[plugins."@usepico/test-counted"]\nenabled   =   false  # here\n\n[plugins."@usepico/todo"]\n\n[other]\nkey = 1\n';
        const { home, report } = yield* reportFor(toml, [requirer, disabled.plugin, plain]);
        expect(Host.reportText(report)).toBe(
          [
            "@usepico/test-counted   test/counted   off  disabled in pico.toml",
            "@usepico/test-plain     test/plain     on",
            "@usepico/test-requirer  test/requirer  off  it requires test/counted, which is not on",
            'warning: [plugins."@usepico/todo"] matches no plugin',
            "warning: pico.toml: unknown key other",
          ].join("\n"),
        );
        expect(disabled.setups()).toBe(0);
        expect(yield* exists(`${home}/data/@usepico/test-counted`)).toBe(false);
        expect(yield* exists(`${home}/data/@usepico/test-plain`)).toBe(true);
        expect(yield* readFile(tomlFile(home))).toBe(toml);
      }).pipe(Effect.scoped),
  );

  it.effect("decodes settings through a codec whose transformation is an effect", () =>
    Effect.gen(function* () {
      const Loud = Schema.String.pipe(
        Schema.decodeTo(
          Schema.String,
          SchemaTransformation.transformEffect({
            decode: (text: string) =>
              text === ""
                ? Effect.fail(new SchemaIssue.InvalidValue({ message: "empty" }, text))
                : Effect.promise(async () => text.toUpperCase()),
            encode: (text: string) => Effect.succeed(text.toLowerCase()),
          }),
        ),
      );
      const settings = Schema.Struct({ greeting: Loud });
      const good = counted({ settings });
      const { report: goodReport } = yield* reportFor(
        '[plugins."@usepico/test-counted"]\ngreeting = "hi"\n',
        [good.plugin],
      );
      const bad = counted({ settings });
      const { report: badReport } = yield* reportFor(
        '[plugins."@usepico/test-counted"]\ngreeting = ""\n',
        [bad.plugin],
      );
      expect({
        good: statuses(goodReport),
        received: good.received(),
        bad: statuses(badReport),
      }).toStrictEqual({
        good: { "@usepico/test-counted": on },
        received: { greeting: "HI" },
        bad: { "@usepico/test-counted": off("bad settings: greeting: empty") },
      });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "turns off a plugin whose empty settings struct meets a key without running a codec that never ends",
    () =>
      Effect.gen(function* () {
        const Endless = Schema.String.pipe(
          Schema.decodeTo(
            Schema.String,
            SchemaTransformation.transformEffect({
              decode: () => Effect.never,
              encode: (text: string) => Effect.succeed(text),
            }),
          ),
        );
        const plugin = counted({
          settings: Schema.Struct({
            nested: Schema.optionalKey(Schema.Struct({})),
            endless: Endless,
          }),
        });
        const { report } = yield* reportFor(
          '[plugins."@usepico/test-counted"]\nendless = "x"\n\n[plugins."@usepico/test-counted".nested]\nextra = 1\n',
          [plugin.plugin],
        );
        expect(statuses(report)).toStrictEqual({
          "@usepico/test-counted": off("bad settings: nested.extra: Expected no excess property"),
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "turns off a plugin whose settings codec dies, naming the defect, and boots the others",
    () =>
      Effect.gen(function* () {
        const Dying = Schema.String.pipe(
          Schema.decodeTo(
            Schema.String,
            SchemaTransformation.transformEffect({
              decode: () => Effect.die("decoder died"),
              encode: (text: string) => Effect.succeed(text),
            }),
          ),
        );
        const plugin = counted({ settings: Schema.Struct({ greeting: Dying }) });
        const { report } = yield* reportFor(
          '[plugins."@usepico/test-counted"]\ngreeting = "hi"\n',
          [plain, plugin.plugin],
        );
        expect(statuses(report)).toStrictEqual({
          "@usepico/test-plain": on,
          "@usepico/test-counted": off("bad settings: decoder died"),
        });
        expect(plugin.setups()).toBe(0);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "turns off a plugin whose settings schema throws when it is built, and boots the others",
    () =>
      Effect.gen(function* () {
        const Throwing = Schema.suspend((): Schema.Codec<string> => {
          throw new Error("schema thunk threw");
        });
        const plugin = counted({ settings: Schema.Struct({ greeting: Throwing }) });
        const { report } = yield* reportFor(
          '[plugins."@usepico/test-counted"]\ngreeting = "hi"\n',
          [plain, plugin.plugin],
        );
        expect(statuses(report)).toStrictEqual({
          "@usepico/test-plain": on,
          "@usepico/test-counted": off("bad settings: schema thunk threw"),
        });
        expect(plugin.setups()).toBe(0);
      }).pipe(Effect.scoped),
  );

  it.effect.each([
    ["a TOML syntax error", "[plugins\n", "Expected ']' at line 1, column 9"],
    [
      "plugins that is not a table",
      "plugins = 3\n",
      'plugins: invalid type: 3, expected a table of one table per plugin package, such as [plugins."@usepico/models"]',
    ],
    [
      "a plugin's entry that is not a table",
      '[plugins]\n"@usepico/models" = "on"\n',
      '[plugins."@usepico/models"]: invalid type: "on", expected a table',
    ],
  ] as const)("fails with BadConfig on %s, before any setup or data dir", ([, toml, message]) =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      yield* writeToml(home, toml);
      const plugin = counted();
      const exit = yield* Effect.exit(reportOf(home, [plugin.plugin]));
      expect(exit).toStrictEqual(Exit.fail(new Host.BadConfig({ file: tomlFile(home), message })));
      expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toMatchObject({ message });
      expect(plugin.setups()).toBe(0);
      expect(yield* exists(`${home}/data`)).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect("fails with BadConfig when pico.toml cannot be read", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      yield* writeToml(home, "");
      const fs = yield* FileSystem.FileSystem;
      yield* fs.remove(tomlFile(home));
      yield* fs.makeDirectory(tomlFile(home));
      const exit = yield* Effect.exit(reportOf(home, [counted().plugin]));
      expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toMatchObject({
        _tag: "BadConfig",
        file: tomlFile(home),
      });
    }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
  );
});
