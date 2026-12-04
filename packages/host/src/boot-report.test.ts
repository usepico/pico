import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { booted, builtin, exists, homeWith, roots, setUp, statusOf } from "../test/boot.ts";

const broken = (message: string) => ({ _tag: "Off", reason: { _tag: "Broken", message } });
const badSettings = (message: string) => ({
  _tag: "Off",
  reason: { _tag: "BadSettings", message },
});
const disabled = { _tag: "Off", reason: { _tag: "Disabled", by: "Config" } };
const requiresStrict = { _tag: "Off", reason: { _tag: "Requires", plugins: ["test/strict"] } };

describe("Host.layer", () => {
  it.effect(
    "boots a home without pico.toml or state: each plugin starts with its default settings, and each directory without a usable plugin is off with its reason",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith();
        const report = yield* booted(home);
        expect(report.plugins).toStrictEqual([
          { dir: builtin("bare"), status: broken("it has no src/index.ts") },
          {
            dir: builtin("broken"),
            status: broken(
              "its src/index.ts failed to import: the broken fixture fails while it loads",
            ),
          },
          { dir: builtin("fine"), id: "test/fine", status: { _tag: "On" } },
          { dir: builtin("loose"), status: broken("it has no package.json") },
          { dir: builtin("needy"), id: "test/needy", status: requiresStrict },
          { dir: builtin("quiet"), id: "test/quiet", status: { _tag: "On" } },
          {
            dir: builtin("stray"),
            status: broken(
              'its default export is not a Plugin.define(...) value: Missing key\n  at ["api"]',
            ),
          },
          {
            dir: builtin("strict"),
            id: "test/strict",
            status: badSettings('Missing key\n  at ["limit"]'),
          },
          {
            dir: builtin("switch"),
            id: "test/switch",
            status: broken(
              "its settings declare a field named enabled, which pico.toml keeps for turning a plugin off",
            ),
          },
        ]);
        expect(report.setups).toStrictEqual([
          [
            "test/fine set up",
            { settings: { limit: 10, greeting: "Hello" }, dir: `${home}/data/fine` },
          ],
          ["test/quiet set up"],
        ]);
        expect(report.warnings).toStrictEqual([]);
        expect(yield* exists(`${home}/state/pico.db`)).toBe(true);
      }),
  );

  it.effect("never sets up a plugin whose table in pico.toml says enabled = false", () =>
    Effect.gen(function* () {
      const report = yield* booted(
        yield* homeWith({
          toml: '[plugins."test/quiet"]\nenabled = false\n\n[plugins."test/strict"]\nenabled = false\nlimit = "many"\n',
        }),
      );
      expect(statusOf(report, "test/quiet")).toStrictEqual(disabled);
      expect(statusOf(report, "test/strict")).toStrictEqual(disabled);
      expect(statusOf(report, "test/needy")).toStrictEqual(requiresStrict);
      expect(setUp(report)).toStrictEqual(["test/fine set up"]);
    }),
  );

  it.effect(
    "turns a plugin off with a message naming the field its settings get wrong, and never sets it up",
    () =>
      Effect.gen(function* () {
        const report = yield* booted(
          yield* homeWith({
            toml: [
              '[plugins."test/strict"]',
              'limit = "many"',
              'label = "extra"',
              '[plugins."test/quiet"]',
              "verbose = true",
              '[plugins."test/fine"]',
              'enabled = "yes"',
            ].join("\n"),
          }),
        );
        expect(statusOf(report, "test/strict")).toStrictEqual(
          badSettings(
            'Expected no excess property\n  at ["label"]\nExpected number\n  at ["limit"]',
          ),
        );
        expect(statusOf(report, "test/quiet")).toStrictEqual(
          badSettings("it takes no settings, and its table sets verbose"),
        );
        expect(statusOf(report, "test/fine")).toStrictEqual(
          badSettings('Expected boolean\n  at ["enabled"]'),
        );
        expect(setUp(report)).toStrictEqual([]);
      }),
  );

  it.effect("turns off a plugin that requires a plugin pico.toml turned off", () =>
    Effect.gen(function* () {
      const report = yield* booted(
        yield* homeWith({ toml: '[plugins."test/strict"]\nlimit = 2\n' }),
      );
      expect(statusOf(report, "test/strict")).toStrictEqual({ _tag: "On" });
      expect(statusOf(report, "test/needy")).toStrictEqual({ _tag: "On" });
      const off = yield* booted(
        yield* homeWith({ toml: '[plugins."test/strict"]\nenabled = false\nlimit = 2\n' }),
      );
      expect(statusOf(off, "test/needy")).toStrictEqual(requiresStrict);
      expect(setUp(off)).toStrictEqual(["test/fine set up", "test/quiet set up"]);
    }),
  );

  it.effect(
    "gives setup the settings the plugin's schema decoded from its table, without enabled",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({
          toml: '[plugins."test/fine"]\nenabled = true\nlimit = 3\n',
        });
        const report = yield* booted(home);
        expect(report.setups[0]).toStrictEqual([
          "test/fine set up",
          { settings: { limit: 3, greeting: "Hello" }, dir: `${home}/data/fine` },
        ]);
      }),
  );

  it.effect("warns about each table in pico.toml that no plugin has, and boots", () =>
    Effect.gen(function* () {
      const report = yield* booted(
        yield* homeWith({
          toml: '[plugins."test/nobody"]\nlimit = 1\n\n[plugins."test/quiet"]\n\n[plugins."Not An Id"]\n\n[plugins."test/switch"]\n\n[plugins."test/forged"]\n',
          user: { forged: `${roots.misfits}/forged` },
        }),
      );
      expect(report.warnings).toStrictEqual([
        { _tag: "UnknownPlugin", id: "test/nobody", unloaded: [] },
        { _tag: "UnknownPlugin", id: "Not An Id", unloaded: [] },
      ]);
      expect(statusOf(report, "test/quiet")).toStrictEqual({ _tag: "On" });
    }),
  );

  it.effect(
    "names in an unknown table's warning each Broken directory named for the table's <name>, whether or not it gave an id",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({
          toml: [
            '[plugins."acme/notes"]',
            "limit = 1",
            '[plugins."test/broken"]',
            '[plugins."other/switch"]',
            '[plugins."acme/draft"]',
            '[plugins."other/fine"]',
          ].join("\n"),
          user: { notes: builtin("broken"), draft: `${roots.twins}/twin` },
        });
        const report = yield* booted(home);
        expect(report.warnings).toStrictEqual([
          { _tag: "UnknownPlugin", id: "acme/notes", unloaded: [`${home}/user/plugins/notes`] },
          { _tag: "UnknownPlugin", id: "test/broken", unloaded: [builtin("broken")] },
          { _tag: "UnknownPlugin", id: "other/switch", unloaded: [builtin("switch")] },
          { _tag: "UnknownPlugin", id: "acme/draft", unloaded: [`${home}/user/plugins/draft`] },
          { _tag: "UnknownPlugin", id: "other/fine", unloaded: [] },
        ]);
        expect(setUp(report)).toStrictEqual(["test/fine set up", "test/quiet set up"]);
      }),
  );

  it.effect(
    "names no directory in the warning for a table whose key is not a plugin id, though it warns",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({
          toml: '[plugins."notes"]\n\n[plugins."BAD/notes"]\n\n[plugins."scope/notes"]\n',
          user: { notes: builtin("broken") },
        });
        const report = yield* booted(home);
        expect(report.warnings).toStrictEqual([
          { _tag: "UnknownPlugin", id: "notes", unloaded: [] },
          { _tag: "UnknownPlugin", id: "BAD/notes", unloaded: [] },
          { _tag: "UnknownPlugin", id: "scope/notes", unloaded: [`${home}/user/plugins/notes`] },
        ]);
      }),
  );
});
