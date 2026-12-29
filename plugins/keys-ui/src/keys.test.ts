// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import { baseBindings } from "@usepico/keys-ui/api";
import {
  canonical,
  chordOf,
  matches,
  parseKey,
  pressedOf,
  problemOf,
  shown,
  type System,
  systems,
  takenInField,
} from "@usepico/keys-ui/keys";

const press = (init: Partial<KeyboardEvent>) => ({
  key: "",
  code: "",
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...init,
});

const chord = (key: string, system: System = "windows") => {
  const parsed = parseKey(key, system);
  if (parsed === undefined) throw new Error(`${key} does not parse`);
  return parsed;
};

const plain = { ctrl: false, meta: false, alt: false, shift: false };

describe("a key string", () => {
  it.each([
    [
      "Mod+N",
      {
        windows: { ctrl: true, key: "n" },
        linux: { ctrl: true, key: "n" },
        mac: { meta: true, key: "n" },
      },
    ],
    [
      "Ctrl+N",
      {
        windows: { ctrl: true, key: "n" },
        linux: { ctrl: true, key: "n" },
        mac: { ctrl: true, key: "n" },
      },
    ],
    [
      "Ctrl+Tab",
      {
        windows: { ctrl: true, key: "tab" },
        linux: { ctrl: true, key: "tab" },
        mac: { ctrl: true, key: "tab" },
      },
    ],
    [
      "Mod+Tab",
      {
        windows: { ctrl: true, key: "tab" },
        linux: { ctrl: true, key: "tab" },
        mac: { meta: true, key: "tab" },
      },
    ],
    [
      "ctrl+shift+TAB",
      {
        windows: { ctrl: true, shift: true, key: "tab" },
        linux: { ctrl: true, shift: true, key: "tab" },
        mac: { ctrl: true, shift: true, key: "tab" },
      },
    ],
    [
      "Alt+Tab",
      {
        windows: { alt: true, key: "tab" },
        linux: { alt: true, key: "tab" },
        mac: { alt: true, key: "tab" },
      },
    ],
    ["F11", { windows: { key: "f11" }, linux: { key: "f11" }, mac: { key: "f11" } }],
    [
      "Shift+F5",
      {
        windows: { shift: true, key: "f5" },
        linux: { shift: true, key: "f5" },
        mac: { shift: true, key: "f5" },
      },
    ],
    [
      "Mod+Alt+Shift+K",
      {
        windows: { ctrl: true, alt: true, shift: true, key: "k" },
        linux: { ctrl: true, alt: true, shift: true, key: "k" },
        mac: { meta: true, alt: true, shift: true, key: "k" },
      },
    ],
    [
      "Mod++",
      {
        windows: { ctrl: true, key: "+" },
        linux: { ctrl: true, key: "+" },
        mac: { meta: true, key: "+" },
      },
    ],
    ["n", { windows: { key: "n" }, linux: { key: "n" }, mac: { key: "n" } }],
  ] as const)("reads %s as the chord of each system", (key, expected) => {
    for (const system of systems)
      expect(parseKey(key, system), system).toStrictEqual({ ...plain, ...expected[system] });
  });

  it.each([
    "",
    "Mod",
    "Mod+",
    "Mod+Mod+N",
    "Ctrl+Ctrl+N",
    "N+Mod",
    "Meta+N",
    "Mod+Enter",
    "Mod+F13",
    "Mod+F0",
    "Mod+Shift+/",
    "Mod+Shift+1",
    "Mod N",
    "+N",
    "Mod+ ",
    "Tab",
    "Shift+Tab",
    "tab",
    "Mod+Tab+Tab",
  ])("is refused on every system: %s", (key) => {
    for (const system of systems) expect(parseKey(key, system), system).toBeUndefined();
    expect(problemOf(key)).toBeDefined();
  });

  it("is refused for Ctrl and Mod together on Windows and Linux only, with a message to write it per system", () => {
    expect(systems.map((system) => parseKey("Ctrl+Mod+F", system) !== undefined)).toStrictEqual([
      true,
      false,
      false,
    ]);
    expect(problemOf("Ctrl+Mod+F")).toMatch(/Windows and Linux.*each system/u);
    expect(problemOf({ mac: "Ctrl+Mod+F", windows: "F11", linux: "F11" })).toBeUndefined();
    expect(problemOf({ mac: "Mod+F", windows: "Ctrl+Mod+F", linux: "F11" })).toMatch(/^Windows: /u);
  });

  it("is read on its own system when it is written for each", () => {
    const written = { mac: "Ctrl+Mod+F", windows: "F11", linux: "Alt+F11" } as const;
    expect(chordOf(written, "mac")).toStrictEqual({ ...plain, ctrl: true, meta: true, key: "f" });
    expect(chordOf(written, "windows")).toStrictEqual({ ...plain, key: "f11" });
    expect(chordOf(written, "linux")).toStrictEqual({ ...plain, alt: true, key: "f11" });
  });

  it("counts the same key as one however its modifiers are ordered and cased", () => {
    expect(
      ["Mod+Shift+N", "shift+mod+n", "SHIFT+MOD+N"].map((key) => canonical(chord(key))),
    ).toStrictEqual(["ctrl+shift+n", "ctrl+shift+n", "ctrl+shift+n"]);
    expect(canonical(chord("Mod+N"))).not.toBe(canonical(chord("Mod+Shift+N")));
    expect(canonical(chord("Mod+Tab", "mac"))).not.toBe(canonical(chord("Ctrl+Tab", "mac")));
    expect(canonical(chord("Mod+Tab"))).toBe(canonical(chord("Ctrl+Tab")));
  });

  it("is written in the notation of its system", () => {
    expect(
      [
        "Mod+N",
        "Mod+Shift+N",
        "Alt+K",
        "Mod+/",
        "Ctrl+Tab",
        "Ctrl+Shift+Tab",
        "Ctrl+Alt+Shift+Mod+F11",
      ].map((key) =>
        systems.map((system) => parseKey(key, system) && shown(chord(key, system), system)),
      ),
    ).toStrictEqual([
      ["⌘N", "Ctrl+N", "Ctrl+N"],
      ["⇧⌘N", "Ctrl+Shift+N", "Ctrl+Shift+N"],
      ["⌥K", "Alt+K", "Alt+K"],
      ["⌘/", "Ctrl+/", "Ctrl+/"],
      ["⌃⇥", "Ctrl+Tab", "Ctrl+Tab"],
      ["⌃⇧⇥", "Ctrl+Shift+Tab", "Ctrl+Shift+Tab"],
      ["⌃⌥⇧⌘F11", undefined, undefined],
    ]);
  });

  it("takes a field's key only with Control or Command, or as a function key", () => {
    expect(
      ["Mod+N", "Ctrl+Tab", "F11", "Alt+K", "Shift+K", "K"].map((key) => takenInField(chord(key))),
    ).toStrictEqual([true, true, true, false, false, false]);
  });
});

describe("the keys the window binds", () => {
  it("are Command on a Mac and Control elsewhere for each Mod key, and Control on every system for Ctrl+Tab", () => {
    const rows = baseBindings.map(({ key, command }) => [
      command,
      ...systems.map((system) => shown(chord(key as string, system), system)),
    ]);
    expect(rows).toStrictEqual([
      ["pico/ui/close-tab", "⌘W", "Ctrl+W", "Ctrl+W"],
      ["pico/ui/close-window", "⇧⌘W", "Ctrl+Shift+W", "Ctrl+Shift+W"],
      ["pico/ui/open-tab", "⌘T", "Ctrl+T", "Ctrl+T"],
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [
        `pico/ui/go-to-tab-${n}`,
        `⌘${n}`,
        `Ctrl+${n}`,
        `Ctrl+${n}`,
      ]),
      ["pico/ui/reopen-closed", "⇧⌘T", "Ctrl+Shift+T", "Ctrl+Shift+T"],
      ["pico/ui/toggle-sidebar", "⌘B", "Ctrl+B", "Ctrl+B"],
      ["pico/keys-ui/show", "⌘/", "Ctrl+/", "Ctrl+/"],
      ["pico/ui/next-recent-tab", "⌃⇥", "Ctrl+Tab", "Ctrl+Tab"],
      ["pico/ui/previous-recent-tab", "⌃⇧⇥", "Ctrl+Shift+Tab", "Ctrl+Shift+Tab"],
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

  it("tells Command from Control on a Mac, where Mod is Command and Ctrl is Control", () => {
    const [mod, ctrl] = [chord("Mod+N", "mac"), chord("Ctrl+N", "mac")];
    expect(matches(mod, press({ key: "n", metaKey: true }))).toBe(true);
    expect(matches(mod, press({ key: "n", ctrlKey: true }))).toBe(false);
    expect(matches(mod, press({ key: "n", metaKey: true, ctrlKey: true }))).toBe(false);
    expect(matches(ctrl, press({ key: "n" }))).toBe(false);
    expect(matches(ctrl, press({ key: "n", ctrlKey: true }))).toBe(true);
    expect(matches(ctrl, press({ key: "n", metaKey: true }))).toBe(false);
    expect(matches(ctrl, press({ key: "n", ctrlKey: true, metaKey: true }))).toBe(false);
  });

  it("goes by the name of Tab and a function key, with Shift exact", () => {
    const [next, back, f11] = [chord("Ctrl+Tab"), chord("Ctrl+Shift+Tab"), chord("F11")];
    expect(matches(next, press({ key: "Tab", ctrlKey: true }))).toBe(true);
    expect(matches(next, press({ key: "Tab", ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(matches(back, press({ key: "Tab", ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(matches(back, press({ key: "Tab", ctrlKey: true }))).toBe(false);
    expect(matches(next, press({ key: "Tab" }))).toBe(false);
    expect(matches(next, press({ key: "t", ctrlKey: true }))).toBe(false);
    expect(matches(f11, press({ key: "F11" }))).toBe(true);
    expect(matches(f11, press({ key: "F11", shiftKey: true }))).toBe(false);
    expect(matches(f11, press({ key: "F1" }))).toBe(false);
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
