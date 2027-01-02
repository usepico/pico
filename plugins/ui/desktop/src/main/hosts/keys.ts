import type { KeyInput } from "../home-view.ts";

// What a key does to the list of hosts: switches to the nth host, counted from 1, or opens and closes the
// app's menu of hosts.
export type HostKey =
  | { readonly _tag: "Switch"; readonly position: number }
  | { readonly _tag: "Menu" };

// Control on a Mac and Alt elsewhere, where Control+1 to 9 is the tab key of keys-ui, with the digit and no other
// modifier. The physical key is read, so that a layout whose digits need Shift works, and AltGr, which Windows
// reports as Control and Alt together, is left alone.
export const hostKeyOf = (input: KeyInput, platform: NodeJS.Platform): HostKey | undefined => {
  if (input.type !== "keyDown") return undefined;
  const [, digit] = /^Digit([0-9])$/u.exec(input.code) ?? [];
  if (digit === undefined) return undefined;
  const mac = platform === "darwin";
  const only = mac
    ? input.control && !input.alt && !input.shift && !input.meta
    : input.alt && !input.control && !input.shift && !input.meta;
  if (!only) return undefined;
  return digit === "0" ? { _tag: "Menu" } : { _tag: "Switch", position: Number(digit) };
};

// A listener for before-input-event: takes the key from the page when it is one of these, and acts once for a
// key that is held down.
export const hostKeyListener =
  (platform: NodeJS.Platform, act: (key: HostKey) => void) =>
  (event: { readonly preventDefault: () => void }, input: KeyInput) => {
    const key = hostKeyOf(input, platform);
    if (key === undefined) return;
    event.preventDefault();
    if (!input.isAutoRepeat) act(key);
  };
