import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as Host from "@pico/host";
import {
  builtins,
  counted,
  exists,
  reportOf,
  statuses,
  tempHome,
  tomlFile,
  writeToml,
} from "../test/host.ts";

const on = { _tag: "On" } as const;
const off = (reason: string) => ({ _tag: "Off", reason }) as const;

const reportFor = (toml: string, plugins = builtins) =>
  Effect.gen(function* () {
    const home = yield* tempHome;
    yield* writeToml(home, toml);
    return { home, report: yield* reportOf(home, plugins) };
  });

describe("pico.toml", () => {
  it.effect(
    "turns off a plugin its table disables, creates no data dir for it, and the kernel turns off the plugins that require it",
    () =>
      Effect.gen(function* () {
        const { home, report } = yield* reportFor(
          '[plugins."@pico/plugin-models"]\nenabled = false\n',
        );
        expect(statuses(report)).toStrictEqual({
          "@pico/plugin-loop": off("it requires pico/models, which is not on"),
          "@pico/plugin-models": off("disabled in pico.toml"),
          "@pico/plugin-tools": on,
          "@pico/plugin-transcript": on,
        });
        expect(yield* exists(`${home}/data/@pico/plugin-models`)).toBe(false);
        expect(yield* exists(`${home}/data/@pico/plugin-transcript`)).toBe(true);
      }).pipe(Effect.scoped),
  );

  it.effect.each([
    [
      "a setting of the wrong type",
      '[plugins."@pico/plugin-models"]\nauthFile = 3\n',
      "@pico/plugin-models",
      "bad settings: authFile: Expected string",
    ],
    [
      "a key a plugin without settings does not know",
      '[plugins."@pico/plugin-transcript"]\nextra = 1\n',
      "@pico/plugin-transcript",
      "bad settings: extra: Expected no excess property",
    ],
    [
      "a key the settings schema does not know",
      '[plugins."@pico/plugin-models"]\nauthFile = "/x/agent.db"\nextra = 1\n',
      "@pico/plugin-models",
      "bad settings: extra: Expected no excess property",
    ],
    [
      "an enabled that is not a boolean",
      '[plugins."@pico/plugin-transcript"]\nenabled = "no"\n',
      "@pico/plugin-transcript",
      "bad settings: enabled: Expected boolean",
    ],
  ] as const)(
    "turns off a plugin whose table has %s, and boots the others",
    ([, toml, pkg, reason]) =>
      Effect.gen(function* () {
        const { report } = yield* reportFor(toml);
        const seen = statuses(report);
        expect(seen[pkg]).toStrictEqual(off(reason));
        const other =
          pkg === "@pico/plugin-models" ? "@pico/plugin-transcript" : "@pico/plugin-models";
        expect(seen[other]).toStrictEqual(on);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps a plugin that is off by default off until its table sets enabled = true", () =>
    Effect.gen(function* () {
      const absent = counted({ defaultEnabled: false });
      const { report: before } = yield* reportFor("", [absent.plugin]);
      const enabled = counted({ defaultEnabled: false });
      const { report: after } = yield* reportFor(
        '[plugins."@pico/test-counted"]\nenabled = true\n',
        [enabled.plugin],
      );
      expect({
        before: statuses(before),
        setupsBefore: absent.setups(),
        after: statuses(after),
        setupsAfter: enabled.setups(),
      }).toStrictEqual({
        before: { "@pico/test-counted": off("off by default") },
        setupsBefore: 0,
        after: { "@pico/test-counted": on },
        setupsAfter: 1,
      });
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    [
      "is an empty struct",
      Schema.Struct({}),
      '[plugins."@pico/test-counted"]\nextra = 1\n',
      "bad settings: extra: Expected no excess property",
    ],
    [
      "holds an empty struct",
      Schema.Struct({ nested: Schema.optionalKey(Schema.Struct({})) }),
      '[plugins."@pico/test-counted".nested]\nextra = 1\n',
      "bad settings: nested.extra: Expected no excess property",
    ],
  ] as const)(
    "turns off a plugin whose settings schema %s when its table sets a key there",
    ([, settings, toml, reason]) =>
      Effect.gen(function* () {
        const plugin = counted({ settings });
        const { report } = yield* reportFor(toml, [plugin.plugin]);
        expect(statuses(report)).toStrictEqual({ "@pico/test-counted": off(reason) });
        expect(plugin.setups()).toBe(0);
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
        '[plugins."@pico/test-counted"]\ngreeting = "hi"\n',
        [good.plugin],
      );
      const bad = counted({ settings });
      const { report: badReport } = yield* reportFor(
        '[plugins."@pico/test-counted"]\ngreeting = ""\n',
        [bad.plugin],
      );
      expect({
        good: statuses(goodReport),
        received: good.received(),
        bad: statuses(badReport),
      }).toStrictEqual({
        good: { "@pico/test-counted": on },
        received: { greeting: "HI" },
        bad: { "@pico/test-counted": off("bad settings: greeting: empty") },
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
          '[plugins."@pico/test-counted"]\nendless = "x"\n\n[plugins."@pico/test-counted".nested]\nextra = 1\n',
          [plugin.plugin],
        );
        expect(statuses(report)).toStrictEqual({
          "@pico/test-counted": off("bad settings: nested.extra: Expected no excess property"),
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
        const { report } = yield* reportFor('[plugins."@pico/test-counted"]\ngreeting = "hi"\n', [
          ...builtins,
          plugin.plugin,
        ]);
        expect(statuses(report)).toStrictEqual({
          "@pico/plugin-loop": on,
          "@pico/plugin-models": on,
          "@pico/plugin-tools": on,
          "@pico/plugin-transcript": on,
          "@pico/test-counted": off("bad settings: decoder died"),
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
        const { report } = yield* reportFor('[plugins."@pico/test-counted"]\ngreeting = "hi"\n', [
          ...builtins,
          plugin.plugin,
        ]);
        expect(statuses(report)).toStrictEqual({
          "@pico/plugin-loop": on,
          "@pico/plugin-models": on,
          "@pico/plugin-tools": on,
          "@pico/plugin-transcript": on,
          "@pico/test-counted": off("bad settings: schema thunk threw"),
        });
        expect(plugin.setups()).toBe(0);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "warns about a table that matches no plugin and an unknown top-level key, and boots every plugin",
    () =>
      Effect.gen(function* () {
        const { report } = yield* reportFor(
          '[plugins."@acme/nothing"]\nenabled = true\n\n[other]\nkey = 1\n',
        );
        expect(report.warnings).toStrictEqual([
          '[plugins."@acme/nothing"] matches no plugin',
          "pico.toml: unknown key other",
        ]);
        expect(Object.values(statuses(report))).toStrictEqual([on, on, on, on]);
      }).pipe(Effect.scoped),
  );

  it.effect.each([
    ["a TOML syntax error", "[plugins\n", "Expected ']' at line 1, column 9"],
    [
      "plugins that is not a table",
      "plugins = 3\n",
      'plugins: invalid type: 3, expected a table of one table per plugin package, such as [plugins."@pico/plugin-models"]',
    ],
    [
      "a plugin's entry that is not a table",
      '[plugins]\n"@pico/plugin-models" = "on"\n',
      '[plugins."@pico/plugin-models"]: invalid type: "on", expected a table',
    ],
  ] as const)("fails with BadConfig on %s, before any setup or data dir", ([, toml, message]) =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      yield* writeToml(home, toml);
      const plugin = counted();
      const exit = yield* Effect.exit(reportOf(home, [...builtins, plugin.plugin]));
      expect(exit).toStrictEqual(Exit.fail(new Host.BadConfig({ file: tomlFile(home), message })));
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
      const exit = yield* Effect.exit(reportOf(home));
      expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toMatchObject({
        _tag: "BadConfig",
        file: tomlFile(home),
      });
    }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
  );
});

describe("reportText", () => {
  it.effect("prints one line per plugin sorted by package, then one line per warning", () =>
    Effect.gen(function* () {
      const { report } = yield* reportFor(
        '[plugins."@pico/plugin-models"]\nenabled = false\n\n[plugins."@pico/plugin-todo"]\n',
      );
      expect(Host.reportText(report)).toBe(
        [
          "@pico/plugin-loop        pico/loop        off  it requires pico/models, which is not on",
          "@pico/plugin-models      pico/models      off  disabled in pico.toml",
          "@pico/plugin-tools       pico/tools       on",
          "@pico/plugin-transcript  pico/transcript  on",
          'warning: [plugins."@pico/plugin-todo"] matches no plugin',
        ].join("\n"),
      );
    }).pipe(Effect.scoped),
  );
});
