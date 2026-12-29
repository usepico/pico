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

export const matches = (
  chord: Chord,
  event: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">,
) => {
  const modHeld = isMod({ ctrl: event.ctrlKey, meta: event.metaKey });
  const modOk = chord.mod
    ? modHeld && event.ctrlKey !== event.metaKey
    : !event.ctrlKey && !event.metaKey;
  const letter = /^[a-z]$/u.test(chord.char);
  return (
    modOk &&
    event.altKey === chord.alt &&
    (!letter || event.shiftKey === chord.shift) &&
    (letter ? letterOf(event) : event.key) === chord.char
  );
};
