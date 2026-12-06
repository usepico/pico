import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { booted, homeWith, roots, setUp } from "../test/boot.ts";
import { hangStarted } from "../test/hang.ts";

const broken = (message: string) => ({ _tag: "Off", reason: { _tag: "Broken", message } });

describe("Host.layer finding plugins", () => {
  it.effect(
    "reads each directory in <home>/user/plugins after the builtins, skips files, node_modules and names that start with a dot, and reports a boot step as each directory's import, the settings check and each step of core starts",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({
          user: {
            notes: `${roots.acme}/notes`,
            node_modules: `${roots.twins}/twin`,
            ".draft": `${roots.twins}/twin`,
            "notes.json": `${roots.builtin}/fine/package.json`,
            gone: `${roots.builtin}/gone`,
          },
        });
        const report = yield* booted(home);
        expect(
          report.plugins.map((row) =>
            "dir" in row ? row.dir.slice(row.dir.lastIndexOf("/") + 1) : row.id,
          ),
        ).toStrictEqual([
          "test/fine",
          "test/needy",
          "test/quiet",
          "test/strict",
          "test/switch",
          "gone",
          "notes",
        ]);
        expect(report.plugins.slice(-2)).toStrictEqual([
          {
            dir: `${home}/user/plugins/gone`,
            status: {
              _tag: "Off",
              reason: {
                _tag: "Broken",
                message: `NotFound: FileSystem.stat (${home}/user/plugins/gone)`,
              },
            },
          },
          { dir: `${home}/user/plugins/notes`, id: "acme/notes", status: { _tag: "On" } },
        ]);
        expect(report.steps).toStrictEqual([
          { _tag: "ImportDirectory", dir: `${home}/user/plugins/notes` },
          { _tag: "CheckSettings" },
          { _tag: "OpenDatabase" },
          ...["acme/notes", "pico/config", "pico/plugins", "test/fine", "test/quiet"].map(
            (plugin) => ({ _tag: "SetUp", plugin }),
          ),
          { _tag: "Recover" },
          { _tag: "StartWork" },
        ]);
      }),
  );

  it.effect(
    "turns off a plugin whose directory is not named for its id, and leaves it out of the duplicate id check",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({
          user: { notes: `${roots.acme}/notes`, "notes-old": `${roots.acme}/notes-old` },
        });
        const report = yield* booted(home, []);
        const misnamed = broken("its directory is notes-old, but its id acme/notes names notes");
        expect(report.plugins).toStrictEqual([
          { dir: `${home}/user/plugins/notes`, id: "acme/notes", status: { _tag: "On" } },
          { dir: `${home}/user/plugins/notes-old`, id: "acme/notes", status: misnamed },
        ]);
        expect(setUp(report)).toStrictEqual(["acme/notes set up"]);
      }),
  );

  it.effect(
    "turns off a copy of a plugin whose default export core cannot use as not named for its id, and leaves the copy out of the duplicate id check",
    () =>
      Effect.gen(function* () {
        const twin = `${roots.malformed}/twin`;
        const home = yield* homeWith({ user: { twin, "twin-old": twin } });
        const report = yield* booted(home);
        expect(report.plugins.filter((row) => "dir" in row)).toStrictEqual([
          {
            dir: `${home}/user/plugins/twin`,
            id: "test/twin",
            status: broken(
              'its default export is not a Plugin.define(...) value: Missing key\n  at ["api"]["actions"]',
            ),
          },
          {
            dir: `${home}/user/plugins/twin-old`,
            id: "test/twin",
            status: broken("its directory is twin-old, but its id test/twin names twin"),
          },
        ]);
        expect(setUp(report)).toStrictEqual(["test/fine set up", "test/quiet set up"]);
      }),
  );

  it.effect("counts the id of a directory not named for it as known to pico.toml", () =>
    Effect.gen(function* () {
      const report = yield* booted(
        yield* homeWith({
          user: { "notes-old": `${roots.acme}/notes` },
          toml: '[plugins."acme/notes"]\n',
        }),
      );
      expect(report.warnings).toStrictEqual([]);
    }),
  );

  it.effect(
    "turns off a plugin whose path has a ?, which Bun cannot import from, and says so without importing anything",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({
          user: {
            "hello?world": `${roots.acme}/notes`,
            "hello.ts": `${roots.acme}/notes/src/index.ts`,
          },
        });
        const report = yield* booted(home);
        expect(report.plugins.filter((row) => "dir" in row)).toStrictEqual([
          {
            dir: `${home}/user/plugins/hello?world`,
            status: {
              _tag: "Off",
              reason: {
                _tag: "Broken",
                message:
                  "its src/index.ts failed to import: Bun cannot import a module whose path contains ?",
              },
            },
          },
        ]);
        expect(setUp(report)).toStrictEqual(["test/fine set up", "test/quiet set up"]);
      }),
  );

  it.effect(
    "gives each import 1 minute, then turns its plugin off and starts the plugins after it",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({
          user: { hang: `${roots.stalled}/hang`, notes: `${roots.acme}/notes` },
        });
        const boot = yield* Effect.forkChild(booted(home, []));
        yield* Effect.promise(() => hangStarted.promise);
        yield* TestClock.adjust("1 minute");
        const report = yield* Fiber.join(boot);
        expect(report.plugins).toStrictEqual([
          {
            dir: `${home}/user/plugins/hang`,
            status: broken("its src/index.ts did not finish importing within 1m"),
          },
          { dir: `${home}/user/plugins/notes`, id: "acme/notes", status: { _tag: "On" } },
        ]);
        expect(setUp(report)).toStrictEqual(["acme/notes set up"]);
        expect(report.steps.slice(0, 3)).toStrictEqual([
          { _tag: "ImportDirectory", dir: `${home}/user/plugins/hang` },
          { _tag: "ImportDirectory", dir: `${home}/user/plugins/notes` },
          { _tag: "CheckSettings" },
        ]);
      }),
  );

  it.effect("imports the directory of a plugin pico.toml turns off, with its boot step", () =>
    Effect.gen(function* () {
      const home = yield* homeWith({
        toml: '[plugins."acme/notes"]\nenabled = false\n',
        user: { notes: `${roots.acme}/notes` },
      });
      const report = yield* booted(home, []);
      expect(report.plugins).toStrictEqual([
        {
          dir: `${home}/user/plugins/notes`,
          id: "acme/notes",
          status: { _tag: "Off", reason: { _tag: "Disabled", by: "Config" } },
        },
      ]);
      expect(report.steps).toStrictEqual([
        { _tag: "ImportDirectory", dir: `${home}/user/plugins/notes` },
        { _tag: "CheckSettings" },
        { _tag: "OpenDatabase" },
        { _tag: "SetUp", plugin: "pico/config" },
        { _tag: "SetUp", plugin: "pico/plugins" },
        { _tag: "Recover" },
        { _tag: "StartWork" },
      ]);
    }),
  );

  it.effect(
    "turns off a plugin whose module does not parse, with each parser message and where it points",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({
          user: { many: `${roots.typos}/many`, one: `${roots.typos}/one` },
        });
        const report = yield* booted(home, []);
        expect(report.plugins).toStrictEqual([
          {
            dir: `${home}/user/plugins/many`,
            status: broken(
              'its src/index.ts failed to import: Parse error\n  Expected identifier but found "{" at input.ts:1:17\n  Expected ":" but found "const" at input.ts:2:1\n  Unexpected = at input.ts:2:7',
            ),
          },
          {
            dir: `${home}/user/plugins/one`,
            status: broken("its src/index.ts failed to import: Unexpected ; at input.ts:1:19"),
          },
        ]);
      }),
  );
});
