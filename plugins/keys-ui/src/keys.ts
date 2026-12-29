export type System = "mac" | "windows" | "linux";

export const systems: ReadonlyArray<System> = ["mac", "windows", "linux"];

export const systemName: Record<System, string> = {
  mac: "Mac",
  windows: "Windows",
  linux: "Linux",
};

// A key as one system presses it: its real modifiers and the key, which is one lowercase printable
// character or a name, "tab" or "f1" to "f12".
export interface Chord {
  readonly ctrl: boolean;
  readonly meta: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
  readonly key: string;
}

export type Written = string | Readonly<Record<System, string>>;

export const systemNow = (): System =>
  navigator.platform.startsWith("Mac")
    ? "mac"
    : navigator.platform.startsWith("Win")
      ? "windows"
      : "linux";

const isNamed = (key: string) => key.length > 1;

const isFunctionKey = (key: string) => /^f\d+$/u.test(key);

const usable =
  "a key is its modifiers and one printable character or key name joined by +, such as Mod+N, Alt+Shift+K or Ctrl+Tab; the key names are Tab and F1 to F12, and Shift goes with a letter or a key name only";

const namedKey = /(^|\+)(tab|f[1-9]|f1[0-2])$/iu;

const keyAndHead = (text: string) => {
  const named = namedKey.exec(text);
  if (named !== null)
    return {
      key: (named[2] ?? "").toLowerCase(),
      head: text.slice(0, named.index + (named[1] ?? "").length),
    };
  const char = text.at(-1);
  return char === undefined || !/^[\x21-\x7e]$/u.test(char)
    ? undefined
    : { key: char.toLowerCase(), head: text.slice(0, -1) };
};

// The chord that text is on a system, or why it is not one there.
const read = (text: string, system: System): Chord | string => {
  const parts = keyAndHead(text);
  if (parts === undefined || (parts.head !== "" && !parts.head.endsWith("+"))) return usable;
  const { key, head } = parts;
  const held = { mod: false, ctrl: false, alt: false, shift: false };
  for (const name of head === "" ? [] : head.slice(0, -1).toLowerCase().split("+")) {
    if (name !== "mod" && name !== "ctrl" && name !== "alt" && name !== "shift") return usable;
    if (held[name]) return usable;
    held[name] = true;
  }
  if (held.shift && !/^[a-z]$/u.test(key) && !isNamed(key)) return usable;
  if (system !== "mac" && held.mod && held.ctrl)
    return 'Ctrl and Mod are the same key on Windows and Linux; write the key for each system, such as { mac: "Ctrl+Mod+F", windows: "F11", linux: "F11" }';
  const chord = {
    ctrl: held.ctrl || (held.mod && system !== "mac"),
    meta: held.mod && system === "mac",
    alt: held.alt,
    shift: held.shift,
    key,
  };
  return key === "tab" && !chord.ctrl && !chord.meta && !chord.alt
    ? "Tab needs Mod, Ctrl or Alt, or the key would take the way to move the focus"
    : chord;
};

export const parseKey = (text: string, system: System): Chord | undefined => {
  const chord = read(text, system);
  return typeof chord === "string" ? undefined : chord;
};

export const chordOf = (written: Written, system: System): Chord | undefined =>
  parseKey(typeof written === "string" ? written : written[system], system);

// What is wrong with a key as written, or nothing. A string must read on every system.
export const problemOf = (written: Written): string | undefined => {
  for (const system of systems) {
    const chord = read(typeof written === "string" ? written : written[system], system);
    if (typeof chord === "string")
      return typeof written === "string" ? chord : `${systemName[system]}: ${chord}`;
  }
  return undefined;
};

export const writtenKey = (written: Written) =>
  typeof written === "string"
    ? written
    : `{ ${systems.map((system) => `${system}: "${written[system]}"`).join(", ")} }`;

export const canonical = (chord: Chord) =>
  [
    chord.ctrl && "ctrl",
    chord.meta && "meta",
    chord.alt && "alt",
    chord.shift && "shift",
    chord.key,
  ]
    .filter((part) => part !== false)
    .join("+");

export const shown = (chord: Chord, system: System) => {
  if (system === "mac")
    return `${chord.ctrl ? "⌃" : ""}${chord.alt ? "⌥" : ""}${chord.shift ? "⇧" : ""}${chord.meta ? "⌘" : ""}${chord.key === "tab" ? "⇥" : chord.key.toUpperCase()}`;
  return [
    chord.ctrl && "Ctrl",
    chord.alt && "Alt",
    chord.shift && "Shift",
    chord.key === "tab" ? "Tab" : chord.key.toUpperCase(),
  ]
    .filter((part) => part !== false)
    .join("+");
};

// A key in a text field is the field's own unless it has Control or Command, or is a function key.
export const takenInField = (chord: Chord) => chord.ctrl || chord.meta || isFunctionKey(chord.key);

// A letter is what the press produced when that is a Latin letter, and else the letter on the physical
// key, as for a Cyrillic layout or an Option press that makes another character.
const letterOf = (event: Pick<KeyboardEvent, "key" | "code">) =>
  /^[a-z]$/iu.test(event.key)
    ? event.key.toLowerCase()
    : /^Key([A-Z])$/u.exec(event.code)?.[1]?.toLowerCase();

type Press = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

const modifiersMatch = (chord: Chord, event: Press) =>
  event.ctrlKey === chord.ctrl && event.metaKey === chord.meta && event.altKey === chord.alt;

export const matches = (chord: Chord, event: Press) => {
  const letter = /^[a-z]$/u.test(chord.key);
  const named = isNamed(chord.key);
  return (
    modifiersMatch(chord, event) &&
    (!(letter || named) || event.shiftKey === chord.shift) &&
    (named ? event.key.toLowerCase() : letter ? letterOf(event) : event.key) === chord.key
  );
};

// A layout that types a symbol on its digit row, such as a French one, has no key that types 1, so a
// binding on a digit also matches the physical digit key, which browsers' tab shortcuts do too.
const onDigitKey = (chord: Chord, event: Press) =>
  /^[0-9]$/u.test(chord.key) &&
  modifiersMatch(chord, event) &&
  !event.shiftKey &&
  event.code === `Digit${chord.key}`;

// The first of bound that the press typed the character of, and only when there is none, the first
// on the physical key of a digit.
export const pressedOf = <T extends { readonly chord: Chord }>(
  bound: ReadonlyArray<T>,
  event: Press,
): T | undefined =>
  bound.find(({ chord }) => matches(chord, event)) ??
  bound.find(({ chord }) => onDigitKey(chord, event));
