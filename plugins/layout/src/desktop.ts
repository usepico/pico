import type { DeviceTree } from "@usepico/ui-api";
import { contentOf, launcherOf } from "./content.ts";
import { button, chip, slot, text } from "./controls.ts";
import { dragId, dropId, kinds } from "./drag.ts";
import { currentOf, focusedOf, type Space } from "./layout.ts";
import { ghost, hot, indicator, linesAt, tint } from "./marks.ts";
import type { Gesture } from "./gesture.ts";
import { type Screen, spaceName, titleOf } from "./screen.ts";
import { splitterView } from "./splitter.ts";
import {
  activeOf,
  type Box,
  boxesOf,
  edgesOf,
  type Pane,
  percent,
  type TabId,
  type Tree,
} from "./tree.ts";

export const stripHeight = 36;

export const areaOf = (size: { readonly width: number; readonly height: number }) => ({
  width: size.width,
  height: Math.max(0, size.height - stripHeight - 1),
});

type Desk = Screen & { readonly gesture: Gesture };

const overOf = (screen: Desk) =>
  screen.gesture._tag === "Dragging" ? screen.gesture.over : undefined;

// The renderer reveals a ScrollView's chip again whenever marks inside it move, so not mid-drag.
const revealing = (screen: Desk, k: string) =>
  screen.gesture._tag === "Dragging" ? {} : { reveal: k };

const paneView = (screen: Desk, space: Space, pane: Pane, box: Box): DeviceTree => {
  const active = activeOf(pane);
  const focusedTab = focusedOf(space);
  const focused = focusedTab !== undefined && pane.tabs.includes(focusedTab);
  const over = overOf(screen);
  const zone = over?._tag === "Pane" && over.pane === pane.id ? over.zone : undefined;
  const index = over?._tag === "Bar" && over.pane === pane.id ? over.index : undefined;
  const lines = linesAt(index, pane.tabs.length);
  return {
    t: "View",
    k: `pane:${pane.id}`,
    p: {
      style: {
        position: "absolute",
        top: percent(box.top),
        left: percent(box.left),
        width: percent(box.width),
        height: percent(box.height),
        padding: 3,
        overflow: "hidden",
      },
    },
    c: [
      {
        t: "View",
        p: {
          drop: { id: dropId.pane(pane.id), accepts: [kinds.tab], mode: "zones" },
          style: {
            flex: 1,
            overflow: "hidden",
            backgroundColor: "$background",
            borderWidth: 1,
            borderColor: focused ? "$pico/layout.focus" : "$pico/layout.divider",
          },
        },
        c: [
          {
            t: "View",
            p: {
              style: {
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                paddingHorizontal: 1,
                paddingVertical: 3,
                backgroundColor: "$muted",
              },
            },
            c: [
              ...(index === undefined ? [] : [tint]),
              {
                t: "ScrollView",
                k: "tabs",
                p: {
                  horizontal: true,
                  ...revealing(screen, `tab:${active}`),
                  style: { flexGrow: 0, flexShrink: 1 },
                },
                c: [
                  {
                    t: "View",
                    p: {
                      drop: {
                        id: dropId.bar(pane.id),
                        accepts: [kinds.tab],
                        mode: "list",
                        axis: "x",
                      },
                      style: {
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 4,
                        paddingHorizontal: 3,
                      },
                    },
                    c: pane.tabs.map((tab, at) => {
                      const title = titleOf(screen, space.tabs[tab]);
                      return chip(
                        `tab:${tab}`,
                        title,
                        tab === active,
                        { event: `focus:${tab}`, label: title },
                        { event: `close:${tab}`, label: `Close ${title}` },
                        {
                          drag: {
                            id: dragId({ _tag: "Tab", tab }),
                            kind: kinds.tab,
                            ghost: ghost(title),
                          },
                        },
                        lines(at),
                      );
                    }),
                  },
                ],
              },
              { t: "View", p: { style: { flex: 1 } } },
              button(`split-right:${active}`, "Split right", "◫"),
              button(`split-down:${active}`, "Split down", "⊟"),
              button(`close-pane:${active}`, "Close pane", "×"),
            ],
          },
          { t: "View", p: { style: { flex: 1 } }, c: [contentOf(screen, space, active)] },
          ...(zone === undefined ? [] : [indicator(zone)]),
        ],
      },
    ],
  };
};

// Every Pane is a child of one View, placed by its box, so a split or a closed Pane moves the
// others without remounting their views.
const treeView = (screen: Desk, space: Space, tree: Tree): DeviceTree => ({
  t: "View",
  p: { style: { flex: 1 } },
  c: [
    ...boxesOf(tree).map(({ pane, box }) => paneView(screen, space, pane, box)),
    ...edgesOf(tree).map((edge) => splitterView(screen.gesture, space, edge)),
  ],
});

const strip = (screen: Desk): DeviceTree => {
  const over = overOf(screen);
  const index = over?._tag === "Strip" ? over.index : undefined;
  const lines = linesAt(index, screen.layout.spaces.length);
  return {
    t: "View",
    p: {
      style: {
        height: stripHeight,
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        paddingHorizontal: 3,
        backgroundColor: "$muted",
      },
    },
    c: [
      {
        t: "ScrollView",
        p: {
          horizontal: true,
          ...revealing(screen, `space:${screen.layout.current}`),
          style: { flexGrow: 0, flexShrink: 1 },
        },
        c: [
          {
            t: "View",
            p: {
              drop: { id: dropId.strip, accepts: [kinds.space], mode: "list", axis: "x" },
              style: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 3 },
            },
            c: screen.layout.spaces.map((space, at) => {
              const name = spaceName(screen, space);
              const hovered = over?._tag === "Space" && over.space === space.id;
              return chip(
                `space:${space.id}`,
                name,
                space.id === screen.layout.current,
                { event: `space:${space.id}`, label: `Space ${name}` },
                { event: `close-space:${space.id}`, label: `Close Space ${name}` },
                {
                  drag: {
                    id: dragId({ _tag: "Space", space: space.id }),
                    kind: kinds.space,
                    ghost: ghost(name),
                  },
                  drop: { id: dropId.chip(space.id), accepts: [kinds.tab], mode: "plain" },
                },
                [...lines(at), ...(hovered ? [hot] : [])],
              );
            }),
          },
        ],
      },
      button("new-space", "New Space", "+"),
      { t: "View", p: { style: { flex: 1 } } },
      {
        t: "View",
        p: { style: { flexDirection: "row", alignItems: "center" } },
        c: [slot("pico/layout/strip-end")],
      },
    ],
  };
};

const switcherView = (screen: Screen, order: ReadonlyArray<TabId>, at: number): DeviceTree => {
  const space = currentOf(screen.layout);
  return {
    t: "View",
    p: {
      style: {
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 10,
        alignItems: "center",
        justifyContent: "center",
      },
    },
    c: [
      {
        t: "View",
        k: "switcher",
        p: {
          style: {
            minWidth: 280,
            maxHeight: "80%",
            padding: 6,
            borderRadius: "$radius",
            borderWidth: 1,
            borderColor: "$border",
            backgroundColor: "$popover",
          },
        },
        c: [
          {
            t: "ScrollView",
            p: { reveal: `recent:${order[at]}` },
            c: order.map((tab, index) => ({
              t: "View",
              k: `recent:${tab}`,
              p: {
                style: {
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  marginVertical: 1,
                  borderRadius: "$radius",
                  backgroundColor: index === at ? "$accent" : "transparent",
                },
              },
              c: [
                text(titleOf(screen, space.tabs[tab]), {
                  style: { fontSize: 14, color: "$popover-foreground" },
                }),
              ],
            })),
          },
        ],
      },
    ],
  };
};

export const desktop = (shown: Screen, gesture: Gesture): DeviceTree => {
  const screen = { ...shown, gesture };
  const space = currentOf(screen.layout);
  return {
    t: "View",
    p: { onDrag: { event: "drag" }, style: { flex: 1, backgroundColor: "$background" } },
    c: [
      strip(screen),
      { t: "View", p: { style: { height: 1, backgroundColor: "$border" } } },
      space.root === null
        ? { t: "View", p: { style: { flex: 1 } }, c: [launcherOf(screen, undefined)] }
        : treeView(screen, space, space.root),
      ...(screen.overlay._tag === "Switcher"
        ? [switcherView(screen, screen.overlay.order, screen.overlay.at)]
        : []),
    ],
  };
};
