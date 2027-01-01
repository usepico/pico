import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import { Plugin } from "@usepico/kernel-api";
import { UiHook, UiPlugin } from "@usepico/ui/client";
import {
  canonical,
  chordOf,
  writtenKey,
  problemOf,
  systemName,
  type System,
  systems,
  type Written,
} from "./keys.ts";

export const KeysUiApi = Plugin.api("pico/keys-ui", {});

const Key = Schema.Union([
  Schema.String,
  Schema.Struct({ mac: Schema.String, windows: Schema.String, linux: Schema.String }),
]).check(Schema.makeFilter((key: Written) => problemOf(key) ?? true));

export const Binding = Schema.Struct({
  key: Key,
  command: Schema.String,
  sidebar: Schema.optionalKey(Schema.String),
});
export type Binding = typeof Binding.Type;

const scope = ({ sidebar }: Binding) => sidebar ?? "every sidebar";

const clashSystems = (a: Binding, b: Binding) =>
  systems.filter((system) => {
    const [x, y] = [chordOf(a.key, system), chordOf(b.key, system)];
    return x !== undefined && y !== undefined && canonical(x) === canonical(y);
  });

const overlaps = (a: Binding, b: Binding) =>
  a.sidebar === undefined || b.sidebar === undefined || a.sidebar === b.sidebar;

const named = (found: ReadonlyArray<System>) =>
  found.length === systems.length
    ? "every system"
    : found.map((system) => systemName[system]).join(" and ");

const clashIn = (bindings: ReadonlyArray<Binding>) => {
  for (const [at, binding] of bindings.entries()) {
    for (const earlier of bindings.slice(0, at)) {
      const found = clashSystems(earlier, binding);
      if (found.length > 0 && overlaps(earlier, binding))
        return `binds ${writtenKey(binding.key)} for ${scope(binding)}, which is already bound for ${scope(earlier)} on ${named(found)}`;
    }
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
  { key: "Ctrl+Tab", command: "pico/ui/next-recent-tab" },
  { key: "Ctrl+Shift+Tab", command: "pico/ui/previous-recent-tab" },
];

export class KeysBar extends Feature.Service<KeysBar>()("pico/keys-ui/bar", {
  props: Schema.Struct({}),
}) {}

export class KeyHint extends Feature.Service<KeyHint>()("pico/keys-ui/hint", {
  props: Schema.Struct({ command: Schema.String }),
}) {}

export class KeysNotice extends Feature.Service<KeysNotice>()("pico/keys-ui/notice", {
  props: Schema.Struct({ text: Schema.NullOr(Schema.String) }),
}) {}

export const KeysUi = UiPlugin.api("pico/keys-ui", {
  features: [KeysBar, KeyHint, KeysNotice],
  hooks: {
    bindings: UiHook.define({
      description:
        'Which key runs which command in the desktop window. The value starts with Mod+W, which closes the tab in use, Mod+Shift+W, which closes the window, Mod+T, which opens the menu of the Panel in use, Mod+1 to Mod+9, which show that tab of the Panel in use (Mod+9 the last one) as the commands pico/ui/go-to-tab-1 to pico/ui/go-to-tab-9, Mod+Shift+T, which reopens the newest closed tab or Space, Mod+B, which toggles the sidebar, Mod+/, which shows this list, and Ctrl+Tab and Ctrl+Shift+Tab, which are pico/ui/next-recent-tab and pico/ui/previous-recent-tab, the switcher between recently used tabs of every Space. A plugin gets a shortcut by offering a command and adding a binding here, and listens to no key of the document itself. It holds one { key, command, sidebar? } for each binding. key is a string of modifiers and one key joined by +, in any order and case, such as "Mod+N", "Ctrl+Shift+Tab" or "F11", or an object { mac, windows, linux } of such strings when the systems differ. The modifiers are Mod, Ctrl, Alt and Shift: Ctrl is the Control key on every system, and Mod is Command on a Mac and Control on Windows and Linux, so Mod+Tab and Ctrl+Tab are two keys on a Mac and one on the others, and a string with both Ctrl and Mod is refused because they are one key on Windows and Linux: write an object with one string per system. The key is one printable character, Tab, or F1 to F12, so Enter, the arrow keys and Escape cannot be bound and stay with the field or menu that has the focus. Shift goes with a letter or a name only, and Tab needs Mod, Ctrl or Alt. command is the id of a command a loaded plugin offers with UiPlugin.define; sidebar is the name of a sidebar Feature, and a binding without it holds in every Space. A binding with a sidebar holds while the current Space\'s sidebar is set to that Feature, also while it is hidden. A binding whose command no plugin offers is ignored and not listed. A key pressed in a text field is taken only when it has Mod or Ctrl, or is a function key. A binding on a digit also matches the physical digit key, with Shift not held, when no binding is on the character the press typed, so Mod+1 works on a layout whose digit row types symbols. A key that an element has already handled, by calling preventDefault, is left to it. While a modal dialog is open a key runs its command only when every open modal dialog names that command in data-command, and the command is what closes the dialog. Handlers run by stage, then by plugin name: add a binding, or change the key of one by returning it again with another key. A handler that returns a malformed key, or a key that is already bound for the same sidebar or for every sidebar on any system, is skipped with a warning that names its plugin, the key and the systems that clash.',
      value: Schema.Array(Binding),
      onFailure: "skip",
      check: ({ output }) => clashIn(output),
    }),
  },
});
