import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import {
  type Builtins,
  booted,
  exists,
  homeWith,
  inUser,
  roots,
  setUp,
  statusOf,
  unusable,
} from "../test/boot.ts";
import fine from "../test/roots/builtin/fine/src/index.ts";

const broken = (message: string) => ({ _tag: "Off", reason: { _tag: "Broken", message } });
const badSettings = (message: string) => ({
  _tag: "Off",
  reason: { _tag: "BadSettings", message },
});
const unchecked = (builtin: object) => builtin as Builtins[number];
const disabled = { _tag: "Off", reason: { _tag: "Disabled", by: "Config" } };
const requiresStrict = { _tag: "Off", reason: { _tag: "Requires", plugins: ["test/strict"] } };

describe("Host.layer", () => {
  it.effect(
    "boots a home without pico.toml or state: each plugin starts with its default settings, and each builtin or directory without a usable plugin is off with its reason",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({ user: unusable });
        const report = yield* booted(home);
        expect(report.plugins).toStrictEqual([
          { id: "test/fine", status: { _tag: "On" } },
          { id: "test/needy", status: requiresStrict },
          { id: "test/quiet", status: { _tag: "On" } },
          { id: "test/strict", status: badSettings('Missing key\n  at ["limit"]') },
          {
            id: "test/switch",
            status: broken(
              "its settings declare a field named enabled, which pico.toml keeps for turning a plugin off",
            ),
          },
          { dir: inUser(home, "bare"), status: broken("it has no src/index.ts") },
          {
            dir: inUser(home, "broken"),
            status: broken(
              "its src/index.ts failed to import: the broken fixture fails while it loads",
            ),
          },
          { dir: inUser(home, "loose"), status: broken("it has no package.json") },
          {
            dir: inUser(home, "stray"),
            status: broken(
              'its default export is not a Plugin.define(...) value: Missing key\n  at ["api"]',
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

  it.effect("fails the boot when a builtin has no plugin id the host can read", () =>
    Effect.gen(function* () {
      const failures = yield* Effect.forEach(
        [
          unchecked({ ...fine, api: { ...fine.api, id: "Not Valid" } }),
          unchecked({ ...fine, api: {} }),
          {
            ...fine,
            get api(): Builtins[number]["api"] {
              throw new Error("the api getter throws");
            },
          },
        ],
        (builtin) =>
          Effect.gen(function* () {
            const exit = yield* Effect.exit(booted(yield* homeWith(), [builtin]));
            return Exit.isFailure(exit) ? Cause.squash(exit.cause) : exit.value.plugins;
          }),
      );
      expect(failures.map((failure) => failure instanceof Error && failure.message)).toStrictEqual([
        'a builtin has no plugin id the host can read: its default export is not a Plugin.define(...) value: Expected a plugin id, <scope>/<name> in lowercase kebab\n  at ["api"]["id"]',
        'a builtin has no plugin id the host can read: its default export is not a Plugin.define(...) value: Missing key\n  at ["api"]["id"]',
        "a builtin has no plugin id the host can read: its default export threw while the host read it: the api getter throws",
      ]);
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
            '[plugins."other/either"]',
            '[plugins."acme/draft"]',
            '[plugins."other/fine"]',
            '[plugins."other/twin"]',
          ].join("\n"),
          user: {
            notes: unusable.broken,
            broken: unusable.broken,
            either: `${roots.misfits}/either`,
            draft: `${roots.twins}/twin`,
            twin: `${roots.twins}/twin`,
          },
        });
        const report = yield* booted(home);
        expect(report.warnings).toStrictEqual([
          { _tag: "UnknownPlugin", id: "acme/notes", unloaded: [`${home}/user/plugins/notes`] },
          { _tag: "UnknownPlugin", id: "test/broken", unloaded: [`${home}/user/plugins/broken`] },
          { _tag: "UnknownPlugin", id: "other/either", unloaded: [`${home}/user/plugins/either`] },
          { _tag: "UnknownPlugin", id: "acme/draft", unloaded: [`${home}/user/plugins/draft`] },
          { _tag: "UnknownPlugin", id: "other/fine", unloaded: [] },
          { _tag: "UnknownPlugin", id: "other/twin", unloaded: [] },
        ]);
        expect(setUp(report)).toStrictEqual([
          "test/fine set up",
          "test/quiet set up",
          "test/twin set up",
        ]);
      }),
  );

  it.effect(
    "names no directory in the warning for a table whose key is not a plugin id, though it warns",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({
          toml: '[plugins."notes"]\n\n[plugins."BAD/notes"]\n\n[plugins."scope/notes"]\n',
          user: { notes: unusable.broken },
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
