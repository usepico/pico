import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { defaults, merge, type ThemeTable } from "@usepico/ui-api";
import { UiApi } from "./api.ts";

type TokenDefault = (typeof UiApi.hooks.tokens.value.Type)[number];

const withDefault = (table: ThemeTable, token: TokenDefault): ThemeTable => ({
  light: { ...table.light, colors: { [token.name]: token.light, ...table.light.colors } },
  dark: { ...table.dark, colors: { [token.name]: token.dark, ...table.dark.colors } },
});

export const ui = Plugin.define(UiApi, {
  setup: () =>
    Effect.succeed({
      list: { run: () => Hooks.run(UiApi.hooks.views, []) },
      theme: {
        run: () =>
          Effect.gen(function* () {
            const tokens = yield* Hooks.run(UiApi.hooks.tokens, []);
            const themes = yield* Hooks.run(UiApi.hooks.themes, []);
            return themes.reduce(merge, tokens.reduce(withDefault, defaults));
          }),
      },
    }),
});

export default ui;
