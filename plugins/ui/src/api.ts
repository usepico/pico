import * as Schema from "effect/Schema";
import { Action, Hook, Plugin } from "@usepico/kernel-api";
import { Call, Color, ThemeLayer, ThemeMode, ViewOp } from "@usepico/ui-api";

const ActionName = Call.fields.action;

export const View = Schema.Struct({
  title: Schema.String,
  call: Call,
  kind: Schema.optionalKey(Schema.Literals(["document", "tool"])),
  label: Schema.optionalKey(ActionName),
});
export type View = typeof View.Type;

export const Fill = Schema.Struct({ slot: ActionName, key: Schema.NonEmptyString, call: Call });
export type Fill = typeof Fill.Type;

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
        "Answers the views a client can open, in hook order: each is a title, the call of a view, a streaming query whose items are ViewOps, and optionally its kind and its label. Kind is document or tool; a view without one is a document. Label is the name of a query that takes the view's input and answers its title, such as a session's name. pico/ui runs the views hook on each call.",
      output: Schema.Array(View),
    }),
    slot: Action.query({
      description:
        "Streams the fills of one slot, a named place in another plugin's view, such as pico/layout/strip-end. Its one item is a ViewOp Snapshot with a row per fill, in hook order: the row's key is the fill's key, and its node is a Subscribe node of the fill's call, so a client draws the filler's own view there. A slot that no plugin fills answers a Snapshot with no rows. pico/ui runs the fills hook once per subscription, and the stream stays open without further items.",
      stream: true,
      input: Schema.Struct({ slot: ActionName }),
      output: ViewOp,
    }),
    open: Action.command({
      description:
        "Asks every client to show a view: pico/ui delivers the call, with a fresh id, to each subscription of pico/ui/opens open at that moment, and answers how many it reached. Each client decides what to do with it, such as open it in a new tab. The call's action must be the action of a view pico/ui/list answers at that moment; otherwise pico/ui/open fails and delivers nothing. pico/ui stores no request, so a subscription that starts later never receives it.",
      input: Schema.Struct({ call: Call }),
      output: Schema.Struct({ reached: Schema.Int }),
    }),
    opens: Action.query({
      description:
        "Streams each pico/ui/open request made while the subscription is open, once, as its id and the call of the view to show. Every subscription receives the same id for one request. The stream starts with no items and ends only when its client falls behind: when a request comes while 16 earlier ones still wait unread, the stream fails, it never receives that request, and pico/ui/open does not count it as reached.",
      stream: true,
      output: Schema.Struct({ id: Schema.String, call: Call }),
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
        "Collects the views a client can open, in hook order: each is a title, the call of a view, a streaming query whose items are ViewOps, and optionally its kind and its label. Kind is document or tool; leave it out for a document. Label is the name of a query that takes the view's input and answers its title, such as a session's name; pico/ui passes it on and never calls it. pico/ui runs this hook on an empty list each time pico/ui/list is called. A plugin that offers a view appends it in an extend handler and keeps the views already there. A handler that fails or returns a value the schema rejects is skipped, and its views are left out.",
      value: Schema.Array(View),
      onFailure: "skip",
    }),
    fills: Hook.define({
      description:
        "Collects the fills of slots, the named places other plugins' views leave for others to draw in, in hook order. Each fill is a slot name in the form of an action name, owner first, such as pico/layout/strip-end, a key that is unique within the slot, and the call of the filler's own view, a streaming query whose items are ViewOps. pico/ui runs this hook on an empty list each time pico/ui/slot is subscribed. A plugin that fills a slot appends its fills in an extend handler and keeps the fills already there; it needs to require only pico/ui, not the plugin that owns the slot. When two fills of one slot have the same key, the earlier one wins and the later one is left out. A handler that fails or returns a value the schema rejects is skipped, and its fills are left out.",
      value: Schema.Array(Fill),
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
