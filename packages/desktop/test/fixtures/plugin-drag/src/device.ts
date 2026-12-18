import type { Component, DeviceTree, Instance } from "@usepico/ui-api";

interface State {
  readonly heard: ReadonlyArray<string>;
  readonly unmountOnOver: boolean;
  readonly a1Gone: boolean;
}

const tab = (id: string, kind: string, width = 100): DeviceTree => ({
  t: "Pressable",
  k: id,
  p: {
    onPress: { event: `press ${id}` },
    label: id,
    drag: {
      id,
      kind,
      ghost: {
        t: "Text",
        p: { style: { backgroundColor: "$popover", borderColor: "$border", borderWidth: 1 } },
        c: [id === "tab:a1" ? "a1" : id],
      },
    },
    style: {
      width,
      height: 32,
      justifyContent: "center",
      alignItems: "center",
      borderWidth: 1,
      borderColor: "$border",
    },
    hoverStyle: { backgroundColor: "$muted" },
    pressedStyle: { backgroundColor: "$accent" },
  },
  c: [id],
});

const list = (id: string, accepts: string, children: ReadonlyArray<DeviceTree>): DeviceTree => ({
  t: "View",
  k: id,
  p: {
    drop: { id, accepts: [accepts], mode: "list", axis: "x" },
    style: { flexDirection: "row", width: 300, height: 32, backgroundColor: "$card" },
  },
  c: children,
});

const pane = (id: string): DeviceTree => ({
  t: "View",
  k: id,
  p: {
    drop: { id, accepts: ["tab"], mode: "zones" },
    style: {
      width: 300,
      height: 200,
      borderWidth: 1,
      borderColor: "$border",
      justifyContent: "center",
      alignItems: "center",
    },
  },
  c: [{ t: "Text", c: [id] }],
});

const button = (event: string, label: string): DeviceTree => ({
  t: "Pressable",
  k: event,
  p: {
    onPress: { event },
    label,
    style: { padding: 6, borderWidth: 1, borderColor: "$border", borderRadius: 4 },
  },
  c: [label],
});

const tree = (state: State): DeviceTree => ({
  t: "View",
  p: { onDrag: { event: "drag" }, style: { flexDirection: "row", padding: 12, gap: 16 } },
  c: [
    {
      t: "View",
      k: "drive",
      p: { style: { gap: 8 } },
      c: [
        { t: "Text", k: "title", p: { style: { fontWeight: "600" } }, c: ["acme/drag Drag"] },
        {
          t: "View",
          k: "controls",
          p: { style: { flexDirection: "row", gap: 6 } },
          c: [
            button(
              "unmount",
              state.unmountOnOver ? "keep tab:a1 on over" : "remove tab:a1 on over",
            ),
            button("reset", "reset"),
          ],
        },
        list("strip", "space", [tab("S1", "space"), tab("S2", "space")]),
        {
          t: "View",
          k: "bars",
          p: { style: { flexDirection: "row", gap: 6 } },
          c: [
            list("bar:A", "tab", state.a1Gone ? [] : [tab("tab:a1", "tab")]),
            {
              t: "View",
              k: "gap",
              p: { style: { width: 0 } },
            },
            list("bar:B", "tab", [
              tab("tab:b1", "tab"),
              tab("tab:b2", "tab"),
              tab("tab:b3", "tab"),
            ]),
          ],
        },
        {
          t: "View",
          k: "panes",
          p: { style: { flexDirection: "row" } },
          c: [
            pane("pane:A"),
            {
              t: "View",
              k: "splitter",
              p: {
                resize: { event: "split", axis: "x" },
                style: { width: 6, height: 200, cursor: "col-resize" },
                hoverStyle: { backgroundColor: "$ring" },
              },
            },
            pane("pane:B"),
          ],
        },
        {
          t: "View",
          k: "splitter y",
          p: {
            resize: { event: "split-y", axis: "y" },
            style: { width: 606, height: 6, cursor: "row-resize" },
            hoverStyle: { backgroundColor: "$ring" },
          },
        },
        {
          t: "View",
          k: "hover",
          p: {
            style: { width: 120, height: 30, cursor: "pointer", justifyContent: "center" },
            hoverStyle: { backgroundColor: "$accent" },
          },
          c: ["hover me"],
        },
        {
          t: "ScrollView",
          k: "long",
          p: { horizontal: true, style: { width: 300, height: 32 } },
          c: [
            {
              t: "View",
              k: "bar:long",
              p: {
                drop: { id: "bar:long", accepts: ["tab"], mode: "list" },
                style: { flexDirection: "row", height: 32 },
              },
              c: Array.from({ length: 12 }, (_, at) => ({
                t: "View",
                k: `l${at}`,
                p: {
                  style: {
                    width: 80,
                    height: 32,
                    borderWidth: 1,
                    borderColor: "$border",
                    justifyContent: "center",
                  },
                },
                c: [`l${at}`],
              })),
            },
          ],
        },
      ],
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

// Draws every drag source, drop target and splitter the drag contract has, and logs each event it
// hears, newest last. With "remove tab:a1 on over" on, the first over removes tab:a1's source.
export const Drag: Component = (_props, host) => {
  let state: State = { heard: [], unmountOnOver: false, a1Gone: false };
  let count = 0;
  host.render(tree(state));
  const instance: Instance = {
    update: () => undefined,
    result: () => undefined,
    dispatch: (event, value) => {
      count += 1;
      const line = `${count} ${event} ${JSON.stringify(value)}`;
      const over =
        event === "drag" &&
        typeof value === "object" &&
        value !== null &&
        "type" in value &&
        value.type === "over";
      state = {
        heard: event === "reset" ? [] : [...state.heard, line].slice(-60),
        unmountOnOver: event === "unmount" ? !state.unmountOnOver : state.unmountOnOver,
        a1Gone: event === "reset" ? false : state.a1Gone || (state.unmountOnOver && over),
      };
      host.render(tree(state));
    },
    resize: () => undefined,
    dispose: () => undefined,
  };
  return instance;
};
