import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { booted, homeWith, roots, setUp, statusOf } from "../test/boot.ts";

const offByDefault = { _tag: "Off", reason: { _tag: "Disabled", by: "Default" } };
const viewer = { viewer: `${roots.dependents}/viewer` };

describe("Host.layer", () => {
  it.effect(
    "keeps a plugin that is off by default off, with no warning and no log, even when its table sets only settings",
    () =>
      Effect.gen(function* () {
        const bare = yield* booted(yield* homeWith(), roots.defaults);
        expect(bare.plugins).toStrictEqual([
          { dir: `${roots.defaults}/browser`, id: "test/browser", status: offByDefault },
        ]);
        expect(bare.warnings).toStrictEqual([]);
        expect(bare.alerts).toStrictEqual([]);
        expect(bare.setups).toStrictEqual([]);
        const tuned = yield* booted(
          yield* homeWith({ toml: '[plugins."test/browser"]\nheadless = false\n' }),
          roots.defaults,
        );
        expect(statusOf(tuned, "test/browser")).toStrictEqual(offByDefault);
        expect(tuned.warnings).toStrictEqual([]);
        expect(tuned.setups).toStrictEqual([]);
      }),
  );

  it.effect(
    "applies the default of a plugin in <home>/user/plugins as it does in the built-in root",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({ user: { browser: `${roots.defaults}/browser` } });
        const report = yield* booted(home);
        expect(report.plugins.filter(({ dir }) => dir.startsWith(home))).toStrictEqual([
          { dir: `${home}/user/plugins/browser`, id: "test/browser", status: offByDefault },
        ]);
        expect(setUp(report)).toStrictEqual(["test/fine set up", "test/quiet set up"]);
      }),
  );

  it.effect(
    "says pico.toml turned off a plugin that is off by default when its table says enabled = false",
    () =>
      Effect.gen(function* () {
        const report = yield* booted(
          yield* homeWith({ toml: '[plugins."test/browser"]\nenabled = false\n' }),
          roots.defaults,
        );
        expect(statusOf(report, "test/browser")).toStrictEqual({
          _tag: "Off",
          reason: { _tag: "Disabled", by: "Config" },
        });
        expect(report.setups).toStrictEqual([]);
      }),
  );

  it.effect("turns off a plugin that requires a plugin that is off by default", () =>
    Effect.gen(function* () {
      const report = yield* booted(yield* homeWith({ user: viewer }), roots.defaults);
      expect(statusOf(report, "test/browser")).toStrictEqual(offByDefault);
      expect(statusOf(report, "test/viewer")).toStrictEqual({
        _tag: "Off",
        reason: { _tag: "Requires", plugins: ["test/browser"] },
      });
      expect(report.setups).toStrictEqual([]);
    }),
  );

  it.effect(
    "starts a plugin that is off by default when its table says enabled = true, and decodes its settings as usual",
    () =>
      Effect.gen(function* () {
        const on = yield* booted(
          yield* homeWith({ user: viewer, toml: '[plugins."test/browser"]\nenabled = true\n' }),
          roots.defaults,
        );
        expect(statusOf(on, "test/browser")).toStrictEqual({ _tag: "On" });
        expect(statusOf(on, "test/viewer")).toStrictEqual({ _tag: "On" });
        expect(on.setups).toStrictEqual([
          ["test/browser set up", { settings: { headless: true } }],
          ["test/viewer set up"],
        ]);
        const bad = yield* booted(
          yield* homeWith({ toml: '[plugins."test/browser"]\nenabled = true\nheadless = "no"\n' }),
          roots.defaults,
        );
        expect(statusOf(bad, "test/browser")).toStrictEqual({
          _tag: "Off",
          reason: { _tag: "BadSettings", message: 'Expected boolean\n  at ["headless"]' },
        });
        expect(setUp(bad)).toStrictEqual([]);
      }),
  );

  it.effect(
    "turns off with BadSettings a plugin that is off by default when pico.toml's switch for it is not a boolean in a table",
    () =>
      Effect.gen(function* () {
        const flat = yield* booted(
          yield* homeWith({ toml: '[plugins]\n"test/browser" = false\n' }),
          roots.defaults,
        );
        expect(statusOf(flat, "test/browser")).toStrictEqual({
          _tag: "Off",
          reason: {
            _tag: "BadSettings",
            message: '[plugins."test/browser"] must be a table, but it is false',
          },
        });
        const odd = yield* booted(
          yield* homeWith({ toml: '[plugins."test/browser"]\nenabled = "yes"\n' }),
          roots.defaults,
        );
        expect(statusOf(odd, "test/browser")).toStrictEqual({
          _tag: "Off",
          reason: { _tag: "BadSettings", message: 'Expected boolean\n  at ["enabled"]' },
        });
        expect(flat.setups).toStrictEqual([]);
        expect(odd.setups).toStrictEqual([]);
      }),
  );
});
