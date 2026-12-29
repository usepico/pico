// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import { afterEach } from "vitest";
import type { Binding } from "./api.ts";
import { commandOf, groupsOf, type Known } from "@usepico/keys-ui/view";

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
      false,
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
    const [everywhere] = groupsOf(known([{ key: "Mod+Shift+G", command: "acme/a/go" }]), true);
    expect(everywhere?.rows).toStrictEqual([{ label: "Go", key: "⇧⌘G" }]);
  });
});
