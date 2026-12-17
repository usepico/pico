import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Actions } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";
import { defaults, merge, resolveColor } from "@usepico/ui-api";
import { withUi, withWarnings } from "../test/ui.ts";

const theme = Actions.call(UiApi.actions.theme, {});

describe("pico/ui/theme", () => {
  it.effect("answers ui-api's default theme when no plugin adds tokens or theme layers", () =>
    withUi(
      [],
      Effect.map(theme, (answered) => expect(answered).toStrictEqual(defaults)),
    ),
  );

  it.effect(
    "adds a plugin's token defaults to both schemes, and a theme plugin's layer sets a default token in the scheme it names",
    () =>
      withUi(
        ["solar", "tokens"],
        Effect.map(theme, (answered) => {
          expect(answered.dark.colors.card).toBe("#073642");
          expect(answered.dark.colors["acme/tokens.highlight"]).toBe("$card");
          expect(answered.light.colors.card).toBe(defaults.light.colors.card);
          expect(answered.light.colors["acme/tokens.highlight"]).toBe("$card");
          expect(resolveColor(answered, "dark", "$acme/tokens.highlight")).toBe("#073642");
        }),
      ),
  );

  it.effect(
    "lets a theme layer set a plugin's token, whether the theme plugin's name sorts before or after the token's plugin",
    () =>
      Effect.gen(function* () {
        for (const named of [
          ["aaa-theme", "tokens"],
          ["tokens", "zzz-theme"],
        ] as const) {
          const answered = yield* withUi(named, theme);
          expect(answered.dark.colors["acme/tokens.highlight"]).toBe("#ff0000");
        }
      }),
  );

  it.effect("merges theme layers in plugin-name order, so the later layer's value wins", () =>
    Effect.gen(function* () {
      const solarFirst = yield* withUi(["solar", "zzz-theme"], theme);
      expect(solarFirst.dark.colors.card).toBe("#111111");
      const solarLast = yield* withUi(["aaa-theme", "solar"], theme);
      expect(solarLast.dark.colors.card).toBe("#073642");
    }),
  );

  it.effect(
    "keeps a default token and the first default a plugin token gets, whatever a later tokens entry says",
    () =>
      withUi(
        ["tokens", "usurper"],
        Effect.map(theme, (answered) => {
          expect(answered.dark.colors.card).toBe(defaults.dark.colors.card);
          expect(answered.light.colors.card).toBe(defaults.light.colors.card);
          expect(answered.dark.colors["acme/tokens.highlight"]).toBe("$card");
          expect(answered.light.colors["acme/tokens.highlight"]).toBe("$card");
        }),
      ),
  );

  it.effect(
    "skips a tokens or themes handler that fails or returns a value the schema rejects, and keeps what the other plugins add",
    () =>
      withWarnings(withUi(["broken-theme", "rejected-theme", "solar", "tokens"], theme)).pipe(
        Effect.map(([answered, warnings]) => {
          const highlight = { colors: { "acme/tokens.highlight": "$card" } };
          expect(answered).toStrictEqual(
            merge(merge(defaults, { light: highlight, dark: highlight }), {
              dark: { colors: { card: "#073642" } },
            }),
          );
          const skipped = (hook: string, plugin: string) =>
            `the pico/ui/${hook} handler of ${plugin} failed; the hook goes on without it`;
          const rejected = expect.stringContaining("does not match the hook's value schema");
          expect(warnings).toStrictEqual([
            {
              message: skipped("tokens", "acme/broken-theme"),
              cause: "the tokens of this plugin are unavailable",
            },
            { message: skipped("tokens", "acme/rejected-theme"), cause: rejected },
            {
              message: skipped("themes", "acme/broken-theme"),
              cause: "the theme of this plugin is unavailable",
            },
            { message: skipped("themes", "acme/rejected-theme"), cause: rejected },
          ]);
        }),
      ),
  );

  it("promises a full table, so a caller's decode rejects a table missing a scheme's colors, radius or mono font", () => {
    const answers = Schema.is(UiApi.actions.theme.output);
    const { colors: _colors, ...noColors } = defaults.light;
    const { radius: _radius, ...noRadius } = defaults.dark;
    expect(answers(defaults)).toBe(true);
    expect(answers({ ...defaults, light: noColors })).toBe(false);
    expect(answers({ ...defaults, dark: noRadius })).toBe(false);
    expect(answers({ ...defaults, dark: { ...defaults.dark, fonts: { sans: "System" } } })).toBe(
      false,
    );
  });

  it.effect("runs the tokens and themes hooks again on each call", () =>
    withUi(
      ["shifting-theme"],
      Effect.gen(function* () {
        const first = yield* theme;
        const second = yield* theme;
        expect(first.dark.colors.card).toBe("#000001");
        expect(first.dark.colors["acme/shifting-theme.accent"]).toBe("#000001");
        expect(second.dark.colors.card).toBe("#000002");
        expect(second.dark.colors["acme/shifting-theme.accent"]).toBe("#000002");
      }),
    ),
  );
});
