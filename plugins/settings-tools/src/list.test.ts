import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { SettingsApi } from "@usepico/settings/api";
import { fakeKeychain } from "@usepico/settings/testing";
import { calling, dialToken, tuner, volume } from "../test/pico.ts";

const rows = (text: string) =>
  text
    .split("\n\n")
    .filter((row) => row.startsWith("acme/dial/"))
    .map((row) => row.split("\n"));

const keys = (text: string) => text.split("\n\n").map((row) => row.split(":")[0]);

describe("settings_list", () => {
  it.effect("lists the settings of every plugin that is on, in order", () =>
    Effect.gen(function* () {
      const seen = yield* calling([["settings_list", {}]]);
      expect(keys(seen.answers[0]?.text ?? "")).toStrictEqual([
        "acme/dial/volume",
        "acme/dial/groups",
        "acme/dial/tuner",
        "pico/pi-providers/authFile",
        "acme/dial/token",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("shows each setting's text, value, default and the schema that accepts a value", () =>
    Effect.gen(function* () {
      const seen = yield* calling([["settings_list", {}]]);
      expect(seen.answers[0]?.failed).toBe(false);
      expect(rows(seen.answers[0]?.text ?? "")).toStrictEqual([
        [
          "acme/dial/volume: Volume",
          "How loud the dial plays, from 1 to 10.",
          "value: 5 (the default)",
          'accepts: {"type":"integer","minimum":1,"maximum":10}',
        ],
        [
          "acme/dial/groups: Groups",
          "How many each named group may run at once.",
          "value: {} (the default)",
          'accepts: {"type":"object","additionalProperties":{"type":"integer","maximum":9007199254740991,"exclusiveMinimum":0}}',
        ],
        [
          "acme/dial/tuner: Tuner",
          "Whether the dial has a tuner. Read once at start.",
          "value: false (the default)",
          'accepts: {"type":"boolean"}',
        ],
        [
          "acme/dial/token: Dial API key (a secret)",
          "Lets the dial call its service.",
          "It is not set.",
          "Only the person sets it, on the Settings page. The value is not shown here.",
        ],
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "says that a saved value waits for a restart, and why a stored value is not used, and nothing else",
    () =>
      Effect.gen(function* () {
        const seen = yield* calling(
          [
            ["settings_save", { set: { [tuner.key]: true } }],
            ["settings_list", {}],
          ],
          { seed: { [volume.key]: 99 } },
        );
        const [volumeRow, , tunerRow] = rows(seen.answers[1]?.text ?? "");
        expect(volumeRow).toStrictEqual([
          "acme/dial/volume: Volume",
          "How loud the dial plays, from 1 to 10.",
          "value: 5 (the default)",
          'accepts: {"type":"integer","minimum":1,"maximum":10}',
          "The stored value is not used, so the default applies: Expected a value between 1 and 10",
        ]);
        expect(tunerRow).toStrictEqual([
          "acme/dial/tuner: Tuner",
          "Whether the dial has a tuner. Read once at start.",
          "value: true, default: false",
          'accepts: {"type":"boolean"}',
          "The saved value applies when pico restarts.",
        ]);
      }).pipe(Effect.scoped),
  );

  const secret = (text: string) => text.split("\n\n").find((row) => row.startsWith(dialToken.key));

  it.effect("says whether a secret is set and never shows its value", () =>
    Effect.gen(function* () {
      const typed = "dial_test_4711";
      const seen = yield* calling([["settings_list", {}]], {
        before: Actions.call(SettingsApi.actions["save-secret"], {
          key: dialToken.key,
          value: typed,
        }),
      });
      expect(secret(seen.answers[0]?.text ?? "")?.split("\n")[2]).toBe("It is set.");
      expect(seen.answers[0]?.text).not.toContain(typed);
    }).pipe(Effect.scoped),
  );

  it.effect("says why a secret cannot be read, and still lists the settings", () =>
    Effect.gen(function* () {
      const keychain = fakeKeychain();
      keychain.failWith = "no secret service";
      const seen = yield* calling([["settings_list", {}]], { keychain });
      expect(secret(seen.answers[0]?.text ?? "")?.split("\n")[2]).toBe(
        "Whether it is set could not be read: the keychain could not be read: no secret service",
      );
      expect(keys(seen.answers[0]?.text ?? "")).toContain("acme/dial/volume");
    }).pipe(Effect.scoped),
  );

  it.effect("says the secrets could not be listed, and still lists the settings", () =>
    Effect.gen(function* () {
      const seen = yield* calling([["settings_list", {}]], { secretsDown: true });
      expect(seen.answers[0]?.failed).toBe(false);
      expect(keys(seen.answers[0]?.text ?? "")).toContain("acme/dial/volume");
      expect(seen.answers[0]?.text).toContain("The secrets could not be listed.");
    }).pipe(Effect.scoped),
  );
});
