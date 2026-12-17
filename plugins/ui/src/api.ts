import * as Schema from "effect/Schema";
import { Action, Hook, Plugin } from "@usepico/kernel-api";
import { Color, Fetch, ThemeLayer, ThemeMode, ViewOp } from "@usepico/ui-api";
import { View } from "./view.ts";

export { View } from "./view.ts";

const isThemeMode = Schema.is(ThemeMode);

const TokenName = Schema.String.check(
  Schema.makeFilter((name: string) => isThemeMode({ colors: { [name]: "transparent" } }), {
    expected: "a token name, such as acme/notes.highlight",
  }),
);

const TokenDefault = Schema.Struct({ name: TokenName, light: Color, dark: Color });

export const UiApi = Plugin.api("pico/ui", {
  actions: {
    root: Action.query({
      description:
        "Streams the root of pico's UI: one Snapshot whose one row, with key root, is a Theme node around a Device node, which runs pico/ui's Tabs component on the views the views hook collected. The Theme node's light and dark tables start from pico/ui's default tokens, add each token the tokens hook collected whose name is not in them yet, then merge each layer the themes hook collected, in hook order, so a later layer's value wins. The stream sends nothing after the Snapshot and stays open until the subscriber ends it. pico/ui adds this action to pico/server's roots, so a client finds it when it initializes.",
      stream: true,
      output: ViewOp,
    }),
    device: Action.query({
      description:
        "Answers the source of pico/ui's device code, the module the Device node of pico/ui/root names, when sha256 is that source's SHA-256. Fails when sha256 names any other source.",
      input: Schema.Struct({
        sha256: Fetch.fields.sha256.annotate({
          description: "The SHA-256 of the source, in lowercase hex",
        }),
      }),
      output: Schema.String,
    }),
  },
  hooks: {
    views: Hook.define({
      description:
        "Collects the views pico/ui shows as tabs, in hook order: each is a title and the call of a view, a streaming query whose items are ViewOps. pico/ui runs this hook on an empty list each time a client subscribes to pico/ui/root. A plugin that offers a view appends it in an extend handler and keeps the views already there. A handler that fails or returns a value the schema rejects is skipped, and its views are left out.",
      value: Schema.Array(View),
      onFailure: "skip",
    }),
    tokens: Hook.define({
      description:
        "Collects the defaults of plugins' own color tokens, one entry per token: a name that starts with the plugin's name, such as acme/notes.highlight, and its light and dark color, such as $card. pico/ui runs this hook on an empty list each time a client subscribes to pico/ui/root. A plugin with color tokens of its own appends their entries in an extend handler and keeps the entries already there. pico/ui adds a token only when its name is not in the theme yet, so an entry never changes a default token such as card, or a token an earlier entry added. A handler that fails or returns a value the schema rejects is skipped, and its entries are left out.",
      value: Schema.Array(TokenDefault),
      onFailure: "skip",
    }),
    themes: Hook.define({
      description:
        "Collects theme layers, each a partial light and dark table of token values, such as a dark card of #073642. pico/ui runs this hook on an empty list each time a client subscribes to pico/ui/root, and merges the layers in hook order over the default tokens and the tokens hook's defaults, so a later layer's value for a token wins. A layer may set any token, a default one such as card or a plugin's such as acme/notes.highlight. A theme plugin appends its layer in an extend handler and keeps the layers already there. A handler that fails or returns a value the schema rejects is skipped, and its layer is left out.",
      value: Schema.Array(ThemeLayer),
      onFailure: "skip",
    }),
  },
});
