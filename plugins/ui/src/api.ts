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
        "Answer the views a client can open, as the views hook collects them on each call, in hook order.",
      output: Schema.Array(View),
    }),
    slot: Action.query({
      description:
        "Stream the fills of one slot as one ViewOp Snapshot with a row per fill, in hook order: the row's key is the fill's key and its node a Subscribe node of the fill's call. A slot no plugin fills answers a Snapshot with no rows. The stream then stays open without further items.",
      stream: true,
      input: Schema.Struct({ slot: ActionName }),
      output: ViewOp,
    }),
    open: Action.command({
      description:
        "Ask every client to show a view: deliver the call, with a fresh id, to each pico/ui/opens subscription open now, and answer how many it reached; each client decides how to show it, such as in a new tab. Nothing is stored, so a later subscription never receives it. Fails, delivering nothing, when the call's action is not a view pico/ui/list answers now.",
      input: Schema.Struct({ call: Call }),
      output: Schema.Struct({ reached: Schema.Int }),
    }),
    opens: Action.query({
      description:
        "Stream each pico/ui/open request made while subscribed, once, with an id every subscription gets for that request. The stream ends only when its client falls behind: a request that comes while 16 earlier ones wait unread fails the stream, and open does not count it as reached.",
      stream: true,
      output: Schema.Struct({ id: Schema.String, call: Call }),
    }),
    theme: Action.query({
      description:
        "Answer pico's light and dark theme tables, each with every color token, the radius and the fonts: pico/ui's default tokens, then the tokens hook's defaults for names not in it yet, with the themes hook's layers merged over them in hook order, so a later layer's value wins.",
      output: Schema.Struct({ light: SchemeTable, dark: SchemeTable }),
    }),
  },
  hooks: {
    views: Hook.define({
      description:
        "Runs on an empty list for each pico/ui/list call, to collect the views a client can open, in hook order. kind is document or tool; leave it out for a document. label names a query that takes the view's input and answers its title, such as a session's name; pico/ui passes it on and never calls it.",
      value: Schema.Array(View),
      onFailure: "skip",
    }),
    fills: Hook.define({
      description:
        "Runs on an empty list for each pico/ui/slot subscription, to collect the fills of slots, the named places a view leaves for other plugins to draw in, in hook order. A fill names its slot like an action, owner first, such as pico/layout/strip-end, a key unique within the slot, and the call of the filler's own view. Of two fills of one slot with one key, the earlier wins. A filler needs to require only pico/ui, not the slot's owner.",
      value: Schema.Array(Fill),
      onFailure: "skip",
    }),
    tokens: Hook.define({
      description:
        "Runs on an empty list for each pico/ui/theme call, to collect the defaults of plugins' own color tokens: a name that starts with the plugin's name, such as acme/notes.highlight, and its light and dark color, such as $card. A token is added only when its name is not in the theme yet, so an entry never changes a default token such as card, or one an earlier entry added.",
      value: Schema.Array(TokenDefault),
      onFailure: "skip",
    }),
    themes: Hook.define({
      description:
        "Runs on an empty list for each pico/ui/theme call, to collect theme layers: partial light and dark tables of token values, such as a dark card of #073642. pico/ui merges the layers in hook order over the default tokens and the tokens hook's defaults, so a later layer's value wins. A layer may set any token, a default one or a plugin's.",
      value: Schema.Array(ThemeLayer),
      onFailure: "skip",
    }),
  },
});
