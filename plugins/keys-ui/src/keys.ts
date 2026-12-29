import { isMod } from "@usepico/ui/client";

export interface Chord {
  readonly mod: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
  readonly char: string;
}

const modifiers = ["mod", "alt", "shift"] as const;

export const parseKey = (key: string): Chord | undefined => {
  const char = key.at(-1);
  if (char === undefined || !/^[\x21-\x7e]$/u.test(char)) return undefined;
  const head = key.slice(0, -1);
  if (head !== "" && !head.endsWith("+")) return undefined;
  const chord = { mod: false, alt: false, shift: false, char: char.toLowerCase() };
  for (const name of head === "" ? [] : head.slice(0, -1).toLowerCase().split("+")) {
    if (name !== "mod" && name !== "alt" && name !== "shift") return undefined;
    if (chord[name]) return undefined;
    chord[name] = true;
  }
  return chord.shift && !/^[a-z]$/u.test(chord.char) ? undefined : chord;
};

export const canonical = (chord: Chord) =>
  [...modifiers.filter((name) => chord[name]), chord.char].join("+");

export const isMac = () => navigator.platform.startsWith("Mac");

export const shown = (chord: Chord, mac = isMac()) => {
  const char = chord.char.toUpperCase();
  return mac
    ? `${chord.alt ? "⌥" : ""}${chord.shift ? "⇧" : ""}${chord.mod ? "⌘" : ""}${char}`
    : [chord.mod && "Ctrl", chord.alt && "Alt", chord.shift && "Shift", char]
        .filter((part) => part !== false)
        .join("+");
};

// A letter is what the press produced when that is a Latin letter, and else the letter on the physical
// key, as for a Cyrillic layout or an Option press that makes another character.
const letterOf = (event: Pick<KeyboardEvent, "key" | "code">) =>
  /^[a-z]$/iu.test(event.key)
    ? event.key.toLowerCase()
    : /^Key([A-Z])$/u.exec(event.code)?.[1]?.toLowerCase();

type Press = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

const modsOk = (chord: Chord, event: Press) => {
  const modHeld = isMod({ ctrl: event.ctrlKey, meta: event.metaKey });
  return (
    (chord.mod ? modHeld && event.ctrlKey !== event.metaKey : !event.ctrlKey && !event.metaKey) &&
    event.altKey === chord.alt
  );
};

export const matches = (chord: Chord, event: Press) => {
  const letter = /^[a-z]$/u.test(chord.char);
  return (
    modsOk(chord, event) &&
    (!letter || event.shiftKey === chord.shift) &&
    (letter ? letterOf(event) : event.key) === chord.char
  );
};

// A layout that types a symbol on its digit row, such as a French one, has no key that types 1, so a
// binding on a digit also matches the physical digit key, which browsers' tab shortcuts do too.
const onDigitKey = (chord: Chord, event: Press) =>
  /^[0-9]$/u.test(chord.char) &&
  modsOk(chord, event) &&
  !event.shiftKey &&
  event.code === `Digit${chord.char}`;

// The first of bound that the press typed the character of, and only when there is none, the first
// on the physical key of a digit.
export const pressedOf = <T extends { readonly chord: Chord }>(
  bound: ReadonlyArray<T>,
  event: Press,
): T | undefined =>
  bound.find(({ chord }) => matches(chord, event)) ??
  bound.find(({ chord }) => onDigitKey(chord, event));
