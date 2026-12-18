import type { Component, DeviceTree, Instance } from "@usepico/ui-api";
import type * as Schema from "effect/Schema";

interface State {
  readonly heard: ReadonlyArray<string>;
  readonly keys: boolean;
  readonly paletteInInputs: boolean;
  readonly keyed: boolean;
  readonly withB: boolean;
  readonly reveal: string;
  readonly inserted: number;
  readonly autoFocus: boolean;
  readonly text: string;
}

const button = (event: string, label: string): DeviceTree => ({
  t: "Pressable",
  k: event,
  p: {
    onPress: { event },
    label,
    style: { padding: 6, borderWidth: 1, borderColor: "$border", borderRadius: 4 },
    pressedStyle: { backgroundColor: "$muted" },
  },
  c: [label],
});

const digits = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

const bindings = (state: State) => [
  { keys: "$mod+KeyK", event: "palette", ...(state.paletteInInputs ? { inInputs: true } : {}) },
  { keys: "Control+Tab", event: "next" },
  { keys: "Control+Shift+Tab", event: "previous" },
  { keys: "Control", on: "keyup" as const, event: "commit" },
  { keys: "$mod+KeyT", event: "new-tab" },
  { keys: "$mod+KeyW", event: "close-tab" },
  ...digits.map((digit) => ({ keys: `Alt+Digit${digit}`, event: "space" })),
];

const box = (label: string, style: Record<string, Schema.Json>): DeviceTree => ({
  t: "View",
  k: label,
  p: { style: { position: "absolute", width: 120, height: 40, ...style } },
  c: [label],
});

const tab = (k: string): DeviceTree => ({
  t: "View",
  k,
  p: { style: { width: 60, padding: 4 } },
  c: [k],
});

const pixel =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOwbvr2HwAFYgKzn+LXXwAAAABJRU5ErkJggg==";

const tree = (state: State): DeviceTree => ({
  t: "View",
  p: { style: { flexDirection: "row", flexWrap: "wrap", padding: 12, gap: 16 } },
  c: [
    {
      t: "View",
      k: "drive",
      p: { style: { width: "100%", maxWidth: 420, gap: 8 } },
      c: drive(state),
    },
    {
      t: "View",
      k: "heard",
      p: { style: { flex: 1, minWidth: 300, gap: 4 } },
      c: [
        { t: "Text", p: { style: { fontWeight: "600" } }, c: ["Heard, newest last"] },
        {
          t: "Text",
          p: { style: { fontFamily: "$font-mono", fontSize: 11 } },
          c: [state.heard.join("\n")],
        },
      ],
    },
  ],
});

const drive = (state: State): ReadonlyArray<DeviceTree> => [
  { t: "Text", k: "title", p: { style: { fontWeight: "600" } }, c: ["acme/fix Inputs"] },
  ...(state.keys ? [{ t: "Keys", k: "keys", p: { bindings: bindings(state) } } as const] : []),
  {
    t: "View",
    k: "controls",
    p: { style: { flexDirection: "row", flexWrap: "wrap", gap: 6 } },
    c: [
      button("hit", "hit"),
      button("toggle-keys", state.keys ? "remove Keys" : "add Keys"),
      button(
        "toggle-in-inputs",
        state.paletteInInputs ? "palette not in inputs" : "palette in inputs",
      ),
      button("toggle-b", state.withB ? "remove b" : "add b"),
      button("toggle-keyed", state.keyed ? "parts by place" : "parts by k"),
      ...["t0", "t5", "t29", "image"].map((k) => button(`reveal-${k}`, `reveal ${k}`)),
      button("insert", "insert before"),
      button("toggle-focus", state.autoFocus ? "hide autoFocus input" : "show autoFocus input"),
    ],
  },
  {
    t: "TextInput",
    k: "input",
    p: {
      value: state.text,
      onChangeText: { event: "typed" },
      placeholder: "type here",
      style: { borderWidth: 1, borderColor: "$border", padding: 4 },
    },
  },
  ...(state.autoFocus
    ? [
        {
          t: "TextInput",
          k: "focused",
          p: {
            value: "",
            onChangeText: { event: "typed-focused" },
            placeholder: "autoFocus",
            autoFocus: true,
          },
        } as const,
      ]
    : []),
  {
    t: "View",
    k: "overlap",
    p: { style: { height: 60, width: 200 } },
    c: [
      box("overlay", { top: 0, left: 0, zIndex: 10, backgroundColor: "#3b82f6" }),
      box("under", { top: 10, left: 10, backgroundColor: "#f59e0b" }),
    ],
  },
  {
    t: "View",
    k: "strip",
    p: { style: { width: 400, borderWidth: 1, borderColor: "$border" } },
    c: [
      {
        t: "ScrollView",
        p: { horizontal: true, reveal: state.reveal },
        c: [
          ...Array.from({ length: state.inserted }, (_, at) => tab(`n${state.inserted - 1 - at}`)),
          ...Array.from({ length: 30 }, (_, at) => tab(`t${at}`)),
          {
            t: "Image",
            k: "image",
            p: { src: { uri: pixel }, alt: "the image", width: 60, height: 24 },
          },
        ],
      },
    ],
  },
  {
    t: "View",
    k: "parts",
    p: { style: { flexDirection: "row", gap: 8 } },
    c: ["a", "b", "c"]
      .filter((name) => name !== "b" || state.withB)
      .map((name) => ({
        t: "Subscribe",
        ...(state.keyed ? { k: name } : {}),
        p: { action: "acme/fix/part", input: { name } },
      })),
  },
  { t: "Subscribe", k: "list", p: { action: "acme/fix/list", input: { where: "opens" } } },
];

const toggles: Readonly<Record<string, (state: State) => Partial<State>>> = {
  "toggle-keys": (state) => ({ keys: !state.keys }),
  "toggle-in-inputs": (state) => ({ paletteInInputs: !state.paletteInInputs }),
  "toggle-b": (state) => ({ withB: !state.withB }),
  "toggle-keyed": (state) => ({ keyed: !state.keyed }),
  "reveal-t0": () => ({ reveal: "t0" }),
  "reveal-t5": () => ({ reveal: "t5" }),
  "reveal-t29": () => ({ reveal: "t29" }),
  "reveal-image": () => ({ reveal: "image" }),
  insert: (state) => ({ inserted: state.inserted + 10 }),
  "toggle-focus": (state) => ({ autoFocus: !state.autoFocus }),
};

// Draws one of each input the contract has and a log of each event it hears, newest last.
export const Inputs: Component = (_props, host) => {
  let state: State = {
    heard: [],
    keys: true,
    paletteInInputs: false,
    keyed: true,
    withB: true,
    reveal: "t29",
    inserted: 0,
    autoFocus: false,
    text: "",
  };
  let count = 0;
  host.render(tree(state));
  const instance: Instance = {
    update: () => undefined,
    result: () => undefined,
    dispatch: (event, value) => {
      count += 1;
      const line = `${count} ${event} ${JSON.stringify(value)}`;
      const toggle = toggles[event];
      state = {
        ...state,
        ...(toggle === undefined ? {} : toggle(state)),
        ...(event === "typed" && typeof value === "string" ? { text: value } : {}),
        heard: [...state.heard, line].slice(-44),
      };
      host.render(tree(state));
    },
    resize: () => undefined,
    dispose: () => undefined,
  };
  return instance;
};

// Shows acme/fix/list under a Device that does not handle opens.
export const Plain: Component = (_props, host) => {
  host.render({
    t: "View",
    p: { style: { padding: 12, gap: 8 } },
    c: [
      "acme/fix Plain (no opens)",
      { t: "Subscribe", p: { action: "acme/fix/list", input: { where: "plain" } } },
    ],
  });
  return {
    update: () => undefined,
    result: () => undefined,
    dispatch: () => undefined,
    resize: () => undefined,
    dispose: () => undefined,
  };
};
