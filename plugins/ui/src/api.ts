import * as Schema from "effect/Schema";
import { Action, Hook, Plugin } from "@usepico/kernel-api";
import { Call, Color, ThemeLayer, ThemeMode } from "@usepico/ui-api";

export const View = Schema.Struct({ title: Schema.String, call: Call });
export type View = typeof View.Type;

const isThemeMode = Schema.is(ThemeMode);

const TokenName = Schema.String.check(
  Schema.makeFilter((name: string) => isThemeMode({ colors: { [name]: "transparent" } }), {
    expected: "a token name, such as acme/notes.highlight",
  }),
);

const TokenDefault = Schema.Struct({ name: TokenName, light: Color, dark: Color });

const SchemeTable = Schema.Struct({
  colors: Schema.requiredKey(ThemeMode.fields.colors),
  radius: Schema.requiredKey(ThemeMode.fields.radius),
  fonts: Schema.Struct({ sans: Schema.String, mono: Schema.String }),
});

export const UiApi = Plugin.api("pico/ui", {
  actions: {
    list: Action.query({
      description:
        "Answers the views a client can open, in hook order: each is a title and the call of a view, a streaming query whose items are ViewOps. pico/ui runs the views hook on each call.",
      output: Schema.Array(View),
    }),
    theme: Action.query({
      description:
        "Answers pico's theme: a light and a dark table, each with every color token, the radius and the fonts. Each table starts from pico/ui's default tokens, adds each token the tokens hook collected whose name is not in it yet, then merges each layer the themes hook collected, in hook order, so a later layer's value wins. pico/ui runs both hooks on each call.",
      output: Schema.Struct({ light: SchemeTable, dark: SchemeTable }),
    }),
  },
  hooks: {
    views: Hook.define({
      description:
        "Collects the views a client can open, in hook order: each is a title and the call of a view, a streaming query whose items are ViewOps. pico/ui runs this hook on an empty list each time pico/ui/list is called. A plugin that offers a view appends it in an extend handler and keeps the views already there. A handler that fails or returns a value the schema rejects is skipped, and its views are left out.",
      value: Schema.Array(View),
      onFailure: "skip",
    }),
    tokens: Hook.define({
      description:
        "Collects the defaults of plugins' own color tokens, one entry per token: a name that starts with the plugin's name, such as acme/notes.highlight, and its light and dark color, such as $card. pico/ui runs this hook on an empty list each time pico/ui/theme is called. A plugin with color tokens of its own appends their entries in an extend handler and keeps the entries already there. pico/ui adds a token only when its name is not in the theme yet, so an entry never changes a default token such as card, or a token an earlier entry added. A handler that fails or returns a value the schema rejects is skipped, and its entries are left out.",
      value: Schema.Array(TokenDefault),
      onFailure: "skip",
    }),
    themes: Hook.define({
      description:
        "Collects theme layers, each a partial light and dark table of token values, such as a dark card of #073642. pico/ui runs this hook on an empty list each time pico/ui/theme is called, and merges the layers in hook order over the default tokens and the tokens hook's defaults, so a later layer's value for a token wins. A layer may set any token, a default one such as card or a plugin's such as acme/notes.highlight. A theme plugin appends its layer in an extend handler and keeps the layers already there. A handler that fails or returns a value the schema rejects is skipped, and its layer is left out.",
      value: Schema.Array(ThemeLayer),
      onFailure: "skip",
    }),
  },
});
