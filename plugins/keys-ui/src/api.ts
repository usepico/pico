import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import { Plugin } from "@usepico/kernel-api";
import { UiHook, UiPlugin } from "@usepico/ui/client";
import { canonical, parseKey } from "./keys.ts";

export const KeysUiApi = Plugin.api("pico/keys-ui", {});

const Key = Schema.String.check(
  Schema.makeFilter((key: string) =>
    parseKey(key) === undefined
      ? "a key is its modifiers and one printable character joined by +, such as Mod+N or Alt+Shift+K; Shift goes with a letter only"
      : true,
  ),
);

export const Binding = Schema.Struct({
  key: Key,
  command: Schema.String,
  sidebar: Schema.optionalKey(Schema.String),
});
export type Binding = typeof Binding.Type;

const scope = ({ sidebar }: Binding) => sidebar ?? "every sidebar";

const sameKey = (a: Binding, b: Binding) => {
  const [x, y] = [parseKey(a.key), parseKey(b.key)];
  return x !== undefined && y !== undefined && canonical(x) === canonical(y);
};

const overlaps = (a: Binding, b: Binding) =>
  a.sidebar === undefined || b.sidebar === undefined || a.sidebar === b.sidebar;

const clashIn = (bindings: ReadonlyArray<Binding>) => {
  for (const [at, binding] of bindings.entries()) {
    const earlier = bindings
      .slice(0, at)
      .find((each) => sameKey(each, binding) && overlaps(each, binding));
    if (earlier !== undefined)
      return `binds ${binding.key} for ${scope(binding)}, which is already bound for ${scope(earlier)}`;
  }
  return undefined;
};

export const baseBindings: ReadonlyArray<Binding> = [
  { key: "Mod+W", command: "pico/ui/close-tab" },
  { key: "Mod+Shift+W", command: "pico/ui/close-window" },
  { key: "Mod+T", command: "pico/ui/open-tab" },
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({
    key: `Mod+${n}`,
    command: `pico/ui/go-to-tab-${n}`,
  })),
  { key: "Mod+Shift+T", command: "pico/ui/reopen-closed" },
  { key: "Mod+B", command: "pico/ui/toggle-sidebar" },
  { key: "Mod+/", command: "pico/keys-ui/show" },
];

export class KeysBar extends Feature.Service<KeysBar>()("pico/keys-ui/bar", {
  props: Schema.Struct({}),
}) {}

export const KeysUi = UiPlugin.api("pico/keys-ui", {
  features: [KeysBar],
  hooks: {
    bindings: UiHook.define({
      description:
        'Which key runs which command in the desktop window. The value starts with Mod+W, which closes the tab in use, Mod+Shift+W, which closes the window, Mod+T, which opens the menu of the Panel in use, Mod+1 to Mod+9, which show that tab of the Panel in use (Mod+9 the last one) as the commands pico/ui/go-to-tab-1 to pico/ui/go-to-tab-9, Mod+Shift+T, which reopens the newest closed tab or Space, Mod+B, which toggles the sidebar, and Mod+/, which shows this list, and holds one { key, command, sidebar? } for each binding: key is its modifiers and one printable character joined by +, in any order and case, such as "Mod+N" or "Mod+Shift+K", where Mod is Command on a Mac and Control elsewhere and Shift goes with a letter only; command is the id of a command a loaded plugin offers with UiPlugin.define; sidebar is the name of a sidebar Feature, and a binding without it holds in every Space. A binding with a sidebar holds while the current Space\'s sidebar is set to that Feature, also while it is hidden. A binding whose command no plugin offers is ignored and not listed. A key pressed in a text field is taken only when it has Mod. A binding on a digit also matches the physical digit key, with Shift not held, when no binding is on the character the press typed, so Mod+1 works on a layout whose digit row types symbols. Handlers run by stage, then by plugin name: add a binding, or change the key of one by returning it again with another key. A handler that returns a malformed key, or a key that is already bound for the same sidebar or for every sidebar, is skipped with a warning that names its plugin and the key.',
      value: Schema.Array(Binding),
      onFailure: "skip",
      check: ({ output }) => clashIn(output),
    }),
  },
});
