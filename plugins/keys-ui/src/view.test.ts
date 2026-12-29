// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import { afterEach } from "vitest";
import type { Binding } from "./api.ts";
import type { System } from "@usepico/keys-ui/keys";
import {
  commandOf as commandOn,
  groupsOf,
  hintOf,
  keysOf,
  type Known,
} from "@usepico/keys-ui/view";

const known = (bindings: ReadonlyArray<Binding>): Known => ({
  bindings,
  labels: new Map([
    ["acme/a/new", "New thing"],
    ["acme/b/new", "Start thing"],
    ["acme/a/go", "Go"],
  ]),
  sidebars: [
    { feature: "acme/a/list", title: "Alpha" },
    { feature: "acme/b/list", title: "Beta" },
  ],
});

const commandOf = (known: Known, chosen: string | null, event: KeyboardEvent) =>
  commandOn(known, chosen, event, "windows");

const press = (init: KeyboardEventInit & { keyCode?: number }, target: Element = document.body) => {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  Object.defineProperty(event, "target", { value: target });
  // happy-dom reports AltGraph for every press with Alt, which a browser does for AltGr alone.
  Object.defineProperty(event, "getModifierState", {
    value: (name: string) => name === "AltGraph" && init.modifierAltGraph === true,
  });
  return event;
};

const bound = known([
  { key: "Mod+G", command: "acme/a/go" },
  { key: "Alt+K", command: "acme/a/go" },
  { key: "Mod+N", command: "acme/a/new", sidebar: "acme/a/list" },
]);

afterEach(() => document.body.replaceChildren());

describe("the command a press runs", () => {
  it("is the one bound for the chosen sidebar or for every sidebar", () => {
    expect(commandOf(bound, null, press({ key: "g", ctrlKey: true }))).toBe("acme/a/go");
    expect(commandOf(bound, "acme/a/list", press({ key: "n", ctrlKey: true }))).toBe("acme/a/new");
    expect(commandOf(bound, "acme/b/list", press({ key: "n", ctrlKey: true }))).toBeUndefined();
    expect(commandOf(bound, null, press({ key: "n", ctrlKey: true }))).toBeUndefined();
  });

  it("is none for a character typed with AltGr, a composed one, or any key while a modal dialog is open", () => {
    const altGr = press({ key: "g", ctrlKey: true, altKey: true, modifierAltGraph: true });
    expect(altGr.getModifierState("AltGraph")).toBe(true);
    expect(
      commandOf(known([{ key: "Mod+Alt+G", command: "acme/a/go" }]), null, altGr),
    ).toBeUndefined();
    expect(
      commandOf(bound, null, press({ key: "g", ctrlKey: true, isComposing: true })),
    ).toBeUndefined();
    expect(
      commandOf(bound, null, press({ key: "g", ctrlKey: true, keyCode: 229 })),
    ).toBeUndefined();
    const dialog = document.createElement("dialog");
    dialog.setAttribute("open", "");
    document.body.append(dialog);
    expect(commandOf(bound, null, press({ key: "g", ctrlKey: true }))).toBeUndefined();
  });

  it("is the command a modal dialog names in data-command, only for that command's key, while the dialog is open", () => {
    const dialog = document.createElement("dialog");
    dialog.setAttribute("open", "");
    dialog.dataset["command"] = "acme/a/go";
    document.body.append(dialog);
    expect(commandOf(bound, null, press({ key: "g", ctrlKey: true }))).toBe("acme/a/go");
    expect(commandOf(bound, null, press({ key: "k", altKey: true }))).toBe("acme/a/go");
    expect(commandOf(bound, "acme/a/list", press({ key: "n", ctrlKey: true }))).toBeUndefined();
    expect(commandOf(bound, null, press({ key: "x", ctrlKey: true }))).toBeUndefined();
  });

  it("leaves Ctrl+Tab to nobody while a modal dialog names another command, as the search box does", () => {
    const keys = known([
      { key: "Mod+K", command: "acme/a/go" },
      { key: "Ctrl+Tab", command: "acme/a/new" },
      { key: "Ctrl+Shift+Tab", command: "acme/a/new" },
    ]);
    const tab = (shiftKey: boolean) => press({ key: "Tab", ctrlKey: true, shiftKey });
    expect(commandOf(keys, null, tab(false))).toBe("acme/a/new");
    expect(commandOf(keys, null, tab(true))).toBe("acme/a/new");
    const dialog = document.createElement("dialog");
    dialog.setAttribute("open", "");
    dialog.dataset["command"] = "acme/a/go";
    document.body.append(dialog);
    expect(commandOf(keys, null, tab(false))).toBeUndefined();
    expect(commandOf(keys, null, tab(true))).toBeUndefined();
    expect(commandOf(keys, null, press({ key: "k", ctrlKey: true }))).toBe("acme/a/go");
  });

  it("takes a command's key only when every modal dialog that is open names that command, whichever is on top", () => {
    const named = (command: string | null) => {
      const dialog = document.createElement("dialog");
      dialog.setAttribute("open", "");
      if (command !== null) dialog.dataset["command"] = command;
      document.body.append(dialog);
    };
    const go = () => commandOf(bound, null, press({ key: "g", ctrlKey: true }));
    named("acme/a/go");
    named(null);
    expect(go()).toBeUndefined();
    document.body.replaceChildren();
    named(null);
    named("acme/a/go");
    expect(go()).toBeUndefined();
    document.body.replaceChildren();
    named("acme/a/go");
    named("acme/a/go");
    expect(go()).toBe("acme/a/go");
  });

  it("is none for a key typed in a text field unless it has Mod", () => {
    const field = document.createElement("input");
    document.body.append(field);
    expect(commandOf(bound, null, press({ key: "k", altKey: true }, field))).toBeUndefined();
    expect(commandOf(bound, null, press({ key: "k", altKey: true }))).toBe("acme/a/go");
    expect(commandOf(bound, null, press({ key: "g", ctrlKey: true }, field))).toBe("acme/a/go");
  });
});

describe("the list of shortcuts", () => {
  it("has a group for the keys that hold everywhere, then one for each sidebar with keys of its own, and leaves out a key whose command is not loaded", () => {
    const groups = groupsOf(
      known([
        { key: "Mod+G", command: "acme/a/go" },
        { key: "Mod+N", command: "acme/b/new", sidebar: "acme/b/list" },
        { key: "Mod+H", command: "acme/gone/h" },
      ]),
      "windows",
    );
    expect(groups).toStrictEqual([
      { sidebar: null, title: "Everywhere", rows: [{ label: "Go", key: "Ctrl+G" }] },
      {
        sidebar: "acme/b/list",
        title: "Beta sidebar",
        rows: [{ label: "Start thing", key: "Ctrl+N" }],
      },
    ]);
  });

  it("writes a key in the notation of a Mac as well", () => {
    const [everywhere] = groupsOf(known([{ key: "Mod+Shift+G", command: "acme/a/go" }]), "mac");
    expect(everywhere?.rows).toStrictEqual([{ label: "Go", key: "⇧⌘G" }]);
  });
});

const tabs = (...keys: ReadonlyArray<[string, string]>): Known => ({
  bindings: keys.map(([key, command]) => ({ key, command })),
  labels: new Map(
    keys.map(([, command]) => [command, command.startsWith("go") ? "Go to tab" : "Other"]),
  ),
  sidebars: [],
});

const digits = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n): [string, string] => [`Mod+${n}`, `go-${n}`]);

describe("the digits of the list", () => {
  it("are one row when adjacent bindings of a label differ in consecutive digits", () => {
    const rows = (system: System) => groupsOf(tabs(["Mod+W", "close"], ...digits), system)[0]?.rows;
    expect(rows("mac")).toStrictEqual([
      { label: "Other", key: "⌘W" },
      { label: "Go to tab", key: "⌘1…9" },
    ]);
    expect(rows("windows")).toStrictEqual([
      { label: "Other", key: "Ctrl+W" },
      { label: "Go to tab", key: "Ctrl+1…9" },
    ]);
  });

  it("show a key a hook moved as a row of its own, and one that stops the run as the end of it", () => {
    const moved = digits.map(([key, command]): [string, string] =>
      command === "go-5" ? ["Alt+5", command] : [key, command],
    );
    expect(groupsOf(tabs(...moved), "windows")[0]?.rows.map(({ key }) => key)).toStrictEqual([
      "Ctrl+1…4",
      "Alt+5",
      "Ctrl+6…9",
    ]);
    expect(
      groupsOf(tabs(["Mod+1", "go-1"], ["Mod+3", "go-3"]), "windows")[0]?.rows.map(
        ({ key }) => key,
      ),
    ).toStrictEqual(["Ctrl+1", "Ctrl+3"]);
  });

  it("stay separate rows when their labels differ, or another binding sits between them", () => {
    const rows = groupsOf(
      tabs(["Mod+1", "go-1"], ["Mod+2", "other-2"], ["Mod+3", "go-3"]),
      "windows",
    )[0]?.rows;
    expect(rows?.map(({ key }) => key)).toStrictEqual(["Ctrl+1", "Ctrl+2", "Ctrl+3"]);
  });
});

describe("the title of a button that stands for a command", () => {
  it("names the command and the key that runs it in the sidebar chosen", () => {
    const sided: Known = {
      bindings: [
        { key: "Mod+N", command: "acme/a/new", sidebar: "acme/a/list" },
        { key: "Mod+G", command: "acme/a/go" },
      ],
      labels: new Map([
        ["acme/a/new", "New thing"],
        ["acme/a/go", "Go"],
      ]),
      sidebars: [],
    };
    expect(hintOf(sided, null, "acme/a/go", "windows")).toBe("Go (Ctrl+G)");
    expect(hintOf(sided, null, "acme/a/go", "mac")).toBe("Go (⌘G)");
    expect(hintOf(sided, "acme/a/list", "acme/a/new", "windows")).toBe("New thing (Ctrl+N)");
    expect(hintOf(sided, null, "acme/a/new", "windows")).toBeUndefined();
    expect(hintOf(sided, null, "acme/gone", "windows")).toBeUndefined();
  });
});

describe("the key of each command", () => {
  it("is the first binding that holds for the chosen sidebar, in the platform's notation, and none for a command that has no key now", () => {
    expect(keysOf(bound, null, "windows")).toStrictEqual([{ command: "acme/a/go", key: "Ctrl+G" }]);
    expect(keysOf(bound, "acme/a/list", "mac")).toStrictEqual([
      { command: "acme/a/go", key: "⌘G" },
      { command: "acme/a/new", key: "⌘N" },
    ]);
    expect(keysOf(bound, "acme/b/list", "windows").map(({ command }) => command)).toStrictEqual([
      "acme/a/go",
    ]);
  });
});

describe("a digit key on a layout that types symbols there", () => {
  it("runs the command of the digit, and gives way to a binding on the symbol", () => {
    const known = tabs(...digits);
    const french = { key: "&", code: "Digit1", ctrlKey: true };
    expect(commandOf(known, null, press(french))).toBe("go-1");
    expect(commandOf(known, null, press({ ...french, key: "!", shiftKey: true }))).toBeUndefined();
    expect(commandOf(tabs(...digits, ["Mod+&", "other"]), null, press(french))).toBe("other");
  });

  it("leaves Mod+- on a German layout to the browser's zoom", () => {
    const known = tabs(["Mod+/", "slash"]);
    expect(
      commandOf(known, null, press({ key: "-", code: "Slash", ctrlKey: true })),
    ).toBeUndefined();
    expect(
      commandOf(known, null, press({ key: ".", code: "Slash", ctrlKey: true })),
    ).toBeUndefined();
  });
});
