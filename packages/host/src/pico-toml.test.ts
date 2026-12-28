import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Host from "@usepico/host";
import {
  counted,
  exists,
  chosenOff,
  fixture,
  on,
  plain,
  readFile,
  reportOf,
  requirer,
  statuses,
  tempHome,
  tomlFile,
  writeToml,
} from "../test/host.ts";
import { plugin } from "../test/user-plugins.ts";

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

  it.effect(
    "starts an installed plugin whose table has a key besides enabled, with a warning that names the plugin and the key, and honours enabled = false beside it",
    () =>
      Effect.gen(function* () {
        const withUrl = counted();
        const { report } = yield* reportFor(
          '[plugins."@usepico/test-counted"]\nurl = "wss://x"\n\n[plugins."@usepico/test-plain"]\nenabled = false\nurl = "y"\n',
          [withUrl.plugin, plain],
        );
        expect(statuses(report)).toStrictEqual({
          "@usepico/test-counted": on,
          "@usepico/test-plain": chosenOff("disabled in pico.toml"),
        });
        expect(report.warnings).toStrictEqual([
          '[plugins."@usepico/test-counted"] unknown key url: a plugin\'s table takes only enabled',
          '[plugins."@usepico/test-plain"] unknown key url: a plugin\'s table takes only enabled',
        ]);
        expect(withUrl.setups()).toBe(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    'fails with BadConfig naming the file, the plugin and enabled when an installed plugin has enabled = "true", 1 or "false", before any setup',
    () =>
      Effect.gen(function* () {
        for (const [toml, shown] of [
          ['enabled = "true"', '"true"'],
          ["enabled = 1", "1"],
          ['enabled = "false"', '"false"'],
        ]) {
          const home = yield* tempHome;
          const plugin = counted();
          yield* writeToml(home, `[plugins."@usepico/test-counted"]\n${toml}\n`);
          const exit = yield* Effect.exit(reportOf(home, [plugin.plugin, plain]));
          expect(exit).toStrictEqual(
            Exit.fail(
              new Host.BadConfig({
                file: tomlFile(home),
                message: `[plugins."@usepico/test-counted"]: enabled: invalid type: ${shown}, expected a boolean`,
              }),
            ),
          );
          expect(plugin.setups()).toBe(0);
          expect(yield* exists(`${home}/data`)).toBe(false);
        }
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails with BadConfig for a bad enabled of a plugin in the release's plugins/ and of one in user/plugins/, naming each",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        yield* plugin(home, "clock");
        yield* writeToml(
          home,
          '[plugins."@acme/plugin-quiet"]\nenabled = "no"\n[plugins."@me/clock"]\nenabled = 0\n',
        );
        const exit = yield* Effect.exit(reportOf(home, [], { quiet: fixture("plugin-quiet") }));
        expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toMatchObject({
          _tag: "BadConfig",
          file: tomlFile(home),
          message:
            '[plugins."@acme/plugin-quiet"]: enabled: invalid type: "no", expected a boolean; [plugins."@me/clock"]: enabled: invalid type: 0, expected a boolean',
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "starts when a plugin that is not installed has a bad enabled, with the warning that its table matches no plugin",
    () =>
      Effect.gen(function* () {
        const { report } = yield* reportFor(
          '[plugins."@acme/gone"]\nenabled = "true"\nurl = "x"\n',
          [plain],
        );
        expect(statuses(report)).toStrictEqual({ "@usepico/test-plain": on });
        expect(report.warnings).toStrictEqual(['[plugins."@acme/gone"] matches no plugin']);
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
