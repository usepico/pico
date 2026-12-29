// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import { canonical, matches, parseKey, pressedOf, shown } from "@usepico/keys-ui/keys";

const press = (init: Partial<KeyboardEvent>) => ({
  key: "",
  code: "",
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...init,
});

const chord = (key: string) => {
  const parsed = parseKey(key);
  if (parsed === undefined) throw new Error(`${key} does not parse`);
  return parsed;
};

describe("a key string", () => {
  it.each(["Mod+N", "mod+n", "Mod+Shift+N", "Shift+Mod+n", "Alt+K", "Mod+/", "Mod++", "n", "1"])(
    "is accepted: %s",
    (key) => {
      expect(parseKey(key)).toBeDefined();
    },
  );

  it.each([
    "",
    "Mod",
    "Mod+",
    "Mod+Mod+N",
    "N+Mod",
    "Ctrl+N",
    "Mod+Enter",
    "Mod+Shift+/",
    "Mod+Shift+1",
    "Mod N",
    "+N",
    "Mod+ ",
  ])("is refused: %s", (key) => expect(parseKey(key)).toBeUndefined());

  it("counts the same key as one however its modifiers are ordered and cased", () => {
    expect(
      ["Mod+Shift+N", "shift+mod+n", "SHIFT+MOD+N"].map((key) => canonical(chord(key))),
    ).toStrictEqual(["mod+shift+n", "mod+shift+n", "mod+shift+n"]);
    expect(canonical(chord("Mod+N"))).not.toBe(canonical(chord("Mod+Shift+N")));
  });

  it("is written in the platform's notation", () => {
    expect(
      [chord("Mod+N"), chord("Mod+Shift+N"), chord("Alt+K"), chord("Mod+/")].map((each) => [
        shown(each, true),
        shown(each, false),
      ]),
    ).toStrictEqual([
      ["⌘N", "Ctrl+N"],
      ["⇧⌘N", "Ctrl+Shift+N"],
      ["⌥K", "Alt+K"],
      ["⌘/", "Ctrl+/"],
    ]);
  });
});

describe("a press matching a key", () => {
  it("needs the Mod of the platform alone, and Control on a Mac is no Mod", () => {
    const mod = chord("Mod+N");
    expect(matches(mod, press({ key: "n", ctrlKey: true }))).toBe(true);
    expect(matches(mod, press({ key: "n", metaKey: true }))).toBe(false);
    expect(matches(mod, press({ key: "n", ctrlKey: true, metaKey: true }))).toBe(false);
    expect(matches(mod, press({ key: "n" }))).toBe(false);
    expect(matches(chord("N"), press({ key: "n", ctrlKey: true }))).toBe(false);
  });

  it("tells a letter from the same letter with Shift or Alt", () => {
    expect(matches(chord("Mod+N"), press({ key: "N", ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(matches(chord("Mod+Shift+N"), press({ key: "N", ctrlKey: true, shiftKey: true }))).toBe(
      true,
    );
    expect(matches(chord("Mod+N"), press({ key: "n", ctrlKey: true, altKey: true }))).toBe(false);
  });

  it("goes by the character the key produced, and by its physical key when that is no Latin letter", () => {
    const mod = chord("Mod+B");
    expect(matches(mod, press({ key: "b", code: "KeyN", ctrlKey: true }))).toBe(true);
    expect(matches(mod, press({ key: "n", code: "KeyB", ctrlKey: true }))).toBe(false);
    expect(matches(mod, press({ key: "и", code: "KeyB", ctrlKey: true }))).toBe(true);
    expect(matches(chord("Alt+K"), press({ key: "˚", code: "KeyK", altKey: true }))).toBe(true);
  });

  it("takes a symbol that a layout types with Shift", () => {
    const slash = chord("Mod+/");
    expect(matches(slash, press({ key: "/", code: "Slash", ctrlKey: true }))).toBe(true);
    expect(matches(slash, press({ key: "/", code: "Digit7", ctrlKey: true, shiftKey: true }))).toBe(
      true,
    );
    expect(matches(slash, press({ key: "7", code: "Digit7", ctrlKey: true }))).toBe(false);
  });
});

describe("a press on a digit key", () => {
  const bound = (...keys: ReadonlyArray<string>) => keys.map((key) => ({ key, chord: chord(key) }));
  const keyOf = (keys: ReadonlyArray<string>, init: Partial<KeyboardEvent>) =>
    pressedOf(bound(...keys), press(init))?.key;

  it("runs the binding on the digit it typed", () => {
    expect(keyOf(["Mod+1", "Mod+2"], { key: "2", code: "Digit2", ctrlKey: true })).toBe("Mod+2");
    expect(keyOf(["Mod+1"], { key: "1", code: "Numpad1", ctrlKey: true })).toBe("Mod+1");
  });

  it("runs the binding on the physical digit key when the layout types a symbol there", () => {
    expect(keyOf(["Mod+1"], { key: "&", code: "Digit1", ctrlKey: true })).toBe("Mod+1");
    expect(keyOf(["Mod+6"], { key: "-", code: "Digit6", ctrlKey: true })).toBe("Mod+6");
    expect(keyOf(["Mod+1"], { key: "&", code: "Digit1", metaKey: true })).toBeUndefined();
  });

  it("leaves a press that types a symbol with Shift to the symbol", () => {
    expect(keyOf(["Mod+1"], { key: "!", code: "Digit1", ctrlKey: true, shiftKey: true })).toBe(
      undefined,
    );
    expect(
      keyOf(["Mod+1", "Mod+!"], { key: "!", code: "Digit1", ctrlKey: true, shiftKey: true }),
    ).toBe("Mod+!");
  });

  it("prefers a binding on the typed character to one on the physical key", () => {
    expect(keyOf(["Mod+1", "Mod+&"], { key: "&", code: "Digit1", ctrlKey: true })).toBe("Mod+&");
    expect(keyOf(["Mod+&", "Mod+1"], { key: "&", code: "Digit1", ctrlKey: true })).toBe("Mod+&");
  });

  it("keeps the modifiers of the binding exact", () => {
    expect(keyOf(["Mod+1"], { key: "&", code: "Digit1", ctrlKey: true, altKey: true })).toBe(
      undefined,
    );
    expect(keyOf(["Alt+1"], { key: "&", code: "Digit1", altKey: true })).toBe("Alt+1");
    expect(keyOf(["Mod+1"], { key: "&", code: "Digit1" })).toBeUndefined();
  });

  it("does not take a letter or a symbol by its physical key", () => {
    expect(keyOf(["Mod+/"], { key: ".", code: "Slash", ctrlKey: true })).toBeUndefined();
    expect(keyOf(["Mod+/"], { key: "-", code: "Slash", ctrlKey: true })).toBeUndefined();
    expect(keyOf(["Mod+/"], { key: "/", code: "Slash", ctrlKey: true })).toBe("Mod+/");
    expect(keyOf(["Mod+B"], { key: "и", code: "KeyB", ctrlKey: true })).toBe("Mod+B");
  });
});
