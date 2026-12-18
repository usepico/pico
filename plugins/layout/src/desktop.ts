import type { DeviceTree } from "@usepico/ui-api";
import { contentOf, launcherOf } from "./content.ts";
import { button, chip, slot, text } from "./controls.ts";
import { currentOf, focusedOf, type Space } from "./layout.ts";
import { type Screen, spaceName, titleOf } from "./screen.ts";
import { activeOf, type Box, boxesOf, type Pane, type TabId, type Tree } from "./tree.ts";

const percent = (value: number) => `${Number(value.toFixed(4))}%` as const;

const paneView = (screen: Screen, space: Space, pane: Pane, box: Box): DeviceTree => {
  const active = activeOf(pane);
  const focusedTab = focusedOf(space);
  const focused = focusedTab !== undefined && pane.tabs.includes(focusedTab);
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
        overflow: "hidden",
        backgroundColor: "$background",
        borderWidth: 1,
        borderColor: focused ? "$ring" : "$border",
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
            paddingHorizontal: 4,
            paddingVertical: 3,
            backgroundColor: "$muted",
          },
        },
        c: [
          {
            t: "ScrollView",
            p: { horizontal: true, reveal: `tab:${active}`, style: { flex: 1 } },
            c: pane.tabs.map((tab) => {
              const title = titleOf(screen, space.tabs[tab]);
              return chip(
                `tab:${tab}`,
                title,
                tab === active,
                { event: `focus:${tab}`, label: title },
                { event: `close:${tab}`, label: `Close ${title}` },
              );
            }),
          },
          button(`split-right:${active}`, "Split right", "◫"),
          button(`split-down:${active}`, "Split down", "⊟"),
          button(`close-pane:${active}`, "Close pane", "×"),
        ],
      },
      { t: "View", p: { style: { flex: 1 } }, c: [contentOf(screen, space, active)] },
    ],
  };
};

// Every Pane is a child of one View, placed by its box, so a split or a closed Pane moves the
// others without remounting their views.
const treeView = (screen: Screen, space: Space, tree: Tree): DeviceTree => ({
  t: "View",
  p: { style: { flex: 1 } },
  c: boxesOf(tree).map(({ pane, box }) => paneView(screen, space, pane, box)),
});

const strip = (screen: Screen): DeviceTree => ({
  t: "View",
  p: {
    style: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 6,
      paddingVertical: 4,
      backgroundColor: "$muted",
    },
  },
  c: [
    {
      t: "ScrollView",
      p: {
        horizontal: true,
        reveal: `space:${screen.layout.current}`,
        style: { flexGrow: 0, flexShrink: 1 },
      },
      c: screen.layout.spaces.map((space) => {
        const name = spaceName(screen, space);
        return chip(
          `space:${space.id}`,
          name,
          space.id === screen.layout.current,
          { event: `space:${space.id}`, label: `Space ${name}` },
          { event: `close-space:${space.id}`, label: `Close Space ${name}` },
        );
      }),
    },
    button("new-space", "New Space", "+"),
    { t: "View", p: { style: { flex: 1 } } },
    {
      t: "View",
      p: { style: { flexDirection: "row", alignItems: "center" } },
      c: [slot("pico/layout/strip-end")],
    },
  ],
});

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

export const desktop = (screen: Screen): DeviceTree => {
  const space = currentOf(screen.layout);
  return {
    t: "View",
    p: { style: { flex: 1, backgroundColor: "$background" } },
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
