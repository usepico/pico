import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { calling, dialToken, tuner, volume } from "../test/pico.ts";

const nothing =
  "Nothing was saved: set and reset are both empty. Give a key and its value in set, or a key in reset.";

describe("settings_save", () => {
  it.effect("saves a value and says so, with no word about a restart", () =>
    Effect.gen(function* () {
      const seen = yield* calling([["settings_save", { set: { [volume.key]: 3 } }]]);
      expect(seen.answers).toStrictEqual([{ failed: false, text: "Saved acme/dial/volume." }]);
      expect(seen.volume).toBe(3);
    }).pipe(Effect.scoped),
  );

  it.effect("says a setting that needs a restart applies when pico restarts", () =>
    Effect.gen(function* () {
      const seen = yield* calling([["settings_save", { set: { [tuner.key]: true } }]]);
      expect(seen.answers).toStrictEqual([
        {
          failed: false,
          text: "Saved acme/dial/tuner. Applies when pico restarts: acme/dial/tuner.",
        },
      ]);
      expect(seen.tuner).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.effect("names only the settings of this call as waiting for a restart", () =>
    Effect.gen(function* () {
      const seen = yield* calling([
        ["settings_save", { set: { [tuner.key]: true } }],
        ["settings_save", { set: { [volume.key]: 4 } }],
      ]);
      expect(seen.answers[1]).toStrictEqual({ failed: false, text: "Saved acme/dial/volume." });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "fails with every problem, its key and its place, and saves none of the values in the call",
    () =>
      Effect.gen(function* () {
        const seen = yield* calling([
          [
            "settings_save",
            {
              set: {
                [volume.key]: 3,
                "acme/dial/groups": { ci: 0, "ci.tests": 0 },
                "acme/dial/nope": 1,
              },
            },
          ],
        ]);
        expect(seen.answers).toStrictEqual([
          {
            failed: true,
            text: [
              "settings_save (pico/settings-tools/save) failed: Nothing was saved. The problems are:",
              '- acme/dial/groups at ["ci"]: Expected a value greater than 0',
              '- acme/dial/groups at ["ci.tests"]: Expected a value greater than 0',
              "- acme/dial/nope: acme/dial/nope is not a known setting",
            ].join("\n"),
          },
        ]);
        expect(seen.volume).toBe(5);
        expect(seen.groups).toStrictEqual({});
      }).pipe(Effect.scoped),
  );

  it.effect("puts the value of a key in reset back to its default", () =>
    Effect.gen(function* () {
      const seen = yield* calling([["settings_save", { reset: [volume.key] }]], {
        seed: { [volume.key]: 8 },
      });
      expect(seen.answers).toStrictEqual([
        { failed: false, text: "Reset to the default: acme/dial/volume." },
      ]);
      expect(seen.volume).toBe(5);
    }).pipe(Effect.scoped),
  );

  it.effect("sets and resets in one call", () =>
    Effect.gen(function* () {
      const seen = yield* calling(
        [["settings_save", { set: { [tuner.key]: true }, reset: [volume.key] }]],
        { seed: { [volume.key]: 8 } },
      );
      expect(seen.answers).toStrictEqual([
        {
          failed: false,
          text: "Saved acme/dial/tuner. Reset to the default: acme/dial/volume. Applies when pico restarts: acme/dial/tuner.",
        },
      ]);
      expect([seen.volume, seen.tuner]).toStrictEqual([5, true]);
    }).pipe(Effect.scoped),
  );

  it.effect("saves nothing and says so when set and reset are both left out or empty", () =>
    Effect.gen(function* () {
      const seen = yield* calling(
        [
          ["settings_save", {}],
          ["settings_save", { set: {}, reset: [] }],
        ],
        { seed: { [volume.key]: 8 } },
      );
      expect(seen.answers.map(({ failed }) => failed)).toStrictEqual([true, true]);
      for (const { text } of seen.answers)
        expect(text).toBe(`settings_save (pico/settings-tools/save) failed: ${nothing}`);
      expect(seen.volume).toBe(8);
    }).pipe(Effect.scoped),
  );

  it.effect("still says the values are saved when the list after the save cannot be read", () =>
    Effect.gen(function* () {
      const seen = yield* calling([["settings_save", { set: { [volume.key]: 3 } }]], {
        listDown: true,
      });
      expect(seen.answers).toStrictEqual([
        {
          failed: false,
          text: "Saved acme/dial/volume. Whether a saved setting waits for a restart could not be read; settings_list shows it.",
        },
      ]);
      expect(seen.volume).toBe(3);
    }).pipe(Effect.scoped),
  );

  it.effect("refuses a secret's key with the way to set it, and saves nothing with it", () =>
    Effect.gen(function* () {
      const seen = yield* calling([
        ["settings_save", { set: { [dialToken.key]: "dial_test_4711", [volume.key]: 3 } }],
      ]);
      expect(seen.answers).toStrictEqual([
        {
          failed: true,
          text: `settings_save (pico/settings-tools/save) failed: Nothing was saved. The problem is:\n- ${dialToken.key}: ${dialToken.key} is a secret, not a setting. The person sets it on the Settings page`,
        },
      ]);
      expect(seen.volume).toBe(5);
    }).pipe(Effect.scoped),
  );
});
