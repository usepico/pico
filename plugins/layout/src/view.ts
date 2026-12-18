import type { Call, DeviceTree } from "@usepico/ui-api";
import {
  activeOf,
  currentOf,
  focusedOf,
  keyOf,
  type Layout,
  type Pane,
  type Space,
  type Tab,
  type TabId,
  type Tree,
} from "./state.ts";

export interface View {
  readonly title: string;
  readonly call: Call;
  readonly kind?: "document" | "tool";
  readonly label?: string;
}

export interface Catalog {
  readonly views: ReadonlyArray<View>;
  readonly byAction: ReadonlyMap<string, View>;
}

export interface Screen {
  readonly layout: Layout;
  readonly catalog: Catalog;
  readonly phone: boolean;
  readonly overlay: Overlay;
}

export type Overlay =
  | { readonly _tag: "None" }
  | { readonly _tag: "Switcher"; readonly order: ReadonlyArray<TabId>; readonly at: number }
  | { readonly _tag: "PhoneList" };

export const isDocument = (catalog: Catalog, call: Call) =>
  catalog.byAction.get(call.action)?.kind !== "tool";

export const titleOf = (screen: Pick<Screen, "layout" | "catalog">, tab: Tab | undefined) =>
  tab === undefined || tab._tag === "Launcher"
    ? "New tab"
    : (screen.layout.titles[keyOf(tab.call)] ??
      screen.catalog.byAction.get(tab.call.action)?.title ??
      tab.call.action);

export const spaceName = (screen: Pick<Screen, "layout" | "catalog">, space: Space) => {
  const named = space.recent
    .map((tab) => space.tabs[tab])
    .find((tab) => tab?._tag === "View" && isDocument(screen.catalog, tab.call));
  return named === undefined ? "New Space" : titleOf(screen, named);
};

// The tabs ⌃Tab lists: the current Space's, most recently focused first, without tool views.
export const switchable = (screen: Pick<Screen, "layout" | "catalog">) => {
  const space = currentOf(screen.layout);
  return space.recent.filter((tab) => {
    const each = space.tabs[tab];
    return (
      each !== undefined && (each._tag === "Launcher" || isDocument(screen.catalog, each.call))
    );
  });
};

const slot = (name: string): DeviceTree => ({
  t: "Subscribe",
  p: { action: "pico/ui/slot", input: { slot: name } },
});

const text = (
  content: string,
  style: Extract<DeviceTree, { readonly t: "Text" }>["p"] = {},
): DeviceTree => ({ t: "Text", p: { numberOfLines: 1, ...style }, c: [content] });

const button = (
  event: string,
  label: string,
  glyph: string,
  extra: { readonly k?: string } = {},
): DeviceTree => ({
  t: "Pressable",
  ...extra,
  p: {
    onPress: { event },
    label,
    style: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: "$radius" },
    pressedStyle: { backgroundColor: "$accent" },
  },
  c: [text(glyph, { style: { fontSize: 13, color: "$muted-foreground" } })],
});

const chip = (
  k: string,
  name: string,
  selected: boolean,
  select: { readonly event: string; readonly label: string },
  close: { readonly event: string; readonly label: string },
): DeviceTree => ({
  t: "View",
  k,
  p: {
    style: {
      flexDirection: "row",
      alignItems: "center",
      borderRadius: "$radius",
      backgroundColor: selected ? "$background" : "transparent",
      borderWidth: 1,
      borderColor: selected ? "$border" : "transparent",
    },
  },
  c: [
    {
      t: "Pressable",
      p: {
        onPress: { event: select.event },
        label: select.label,
        style: { paddingHorizontal: 8, paddingVertical: 4, maxWidth: 200 },
      },
      c: [
        text(name, {
          style: {
            fontSize: 13,
            fontWeight: "500",
            color: selected ? "$foreground" : "$muted-foreground",
          },
        }),
      ],
    },
    button(close.event, close.label, "×"),
  ],
});

const notAvailable = (call: Call): DeviceTree => ({
  t: "View",
  p: { style: { flex: 1, alignItems: "center", justifyContent: "center", gap: 4, padding: 16 } },
  c: [
    text("View not available", { style: { fontSize: 14, fontWeight: "500" } }),
    text(`No plugin offers ${call.action}.`, { style: { color: "$muted-foreground" } }),
  ],
});

const launcherOf = (screen: Screen, tab: TabId | undefined): DeviceTree => ({
  t: "ScrollView",
  p: { style: { flex: 1 } },
  c: [
    {
      t: "View",
      p: { style: { padding: 16, gap: 8 } },
      c: [
        text("Open a view", { style: { fontSize: 15, fontWeight: "600" } }),
        ...screen.catalog.views.flatMap((view, at): ReadonlyArray<DeviceTree> =>
          view.kind === "tool"
            ? []
            : [
                {
                  t: "Pressable",
                  p: {
                    onPress: { event: `launch:${at}:${tab ?? ""}` },
                    label: view.title,
                    style: {
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      borderRadius: "$radius",
                      backgroundColor: "$muted",
                      alignSelf: "flex-start",
                    },
                    pressedStyle: { backgroundColor: "$accent" },
                  },
                  c: [text(view.title, { style: { fontSize: 14 } })],
                },
              ],
        ),
        slot("pico/layout/launcher"),
      ],
    },
  ],
});

const contentOf = (screen: Screen, space: Space, tab: TabId): DeviceTree => {
  const shown = space.tabs[tab];
  if (shown === undefined || shown._tag === "Launcher") return launcherOf(screen, tab);
  if (!screen.catalog.byAction.has(shown.call.action)) return notAvailable(shown.call);
  return { t: "View", p: { style: { flex: 1 } }, c: [{ t: "Subscribe", p: shown.call }] };
};

const paneView = (screen: Screen, space: Space, pane: Pane, flex: number): DeviceTree => {
  const active = activeOf(pane);
  const focusedTab = focusedOf(space);
  const focused = focusedTab !== undefined && pane.tabs.includes(focusedTab);
  return {
    t: "View",
    k: `pane:${pane.tabs[0]}`,
    p: {
      style: {
        flex,
        backgroundColor: "$background",
        borderWidth: 1,
        borderColor: focused ? "$ring" : "transparent",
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

const treeView = (screen: Screen, space: Space, tree: Tree, flex: number): DeviceTree => {
  if (tree.type === "tabs") return paneView(screen, space, tree, flex);
  const shares = tree.splitPercentages ?? tree.children.map(() => 1);
  return {
    t: "View",
    p: {
      style: {
        flex,
        flexDirection: tree.direction,
        gap: 1,
        backgroundColor: "$border",
      },
    },
    c: tree.children.map((child, at) => treeView(screen, space, child, shares[at] ?? 1)),
  };
};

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
        style: { flexShrink: 1 },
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
            padding: 6,
            gap: 2,
            borderRadius: "$radius",
            borderWidth: 1,
            borderColor: "$border",
            backgroundColor: "$popover",
          },
        },
        c: order.map((tab, index) => ({
          t: "View",
          k: `recent:${tab}`,
          p: {
            style: {
              paddingHorizontal: 10,
              paddingVertical: 6,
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
  };
};

const bindings = (overlay: Overlay) => [
  { keys: "Control+Tab", event: "cycle-next", inInputs: true },
  { keys: "Control+Shift+Tab", event: "cycle-prev", inInputs: true },
  { keys: "Control", on: "keyup" as const, event: "cycle-commit", inInputs: true },
  ...(overlay._tag === "Switcher"
    ? [{ keys: "Escape", event: "cycle-cancel", inInputs: true }]
    : []),
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({
    keys: `Alt+Digit${n}`,
    event: `space-at:${n}`,
    inInputs: true,
  })),
  { keys: "$mod+w", event: "close-active", inInputs: true },
  { keys: "$mod+t", event: "new-tab", inInputs: true },
];

const desktop = (screen: Screen): DeviceTree => {
  const space = currentOf(screen.layout);
  return {
    t: "View",
    p: { style: { flex: 1, backgroundColor: "$background" } },
    c: [
      strip(screen),
      { t: "View", p: { style: { height: 1, backgroundColor: "$border" } } },
      space.root === null
        ? { t: "View", p: { style: { flex: 1 } }, c: [launcherOf(screen, undefined)] }
        : treeView(screen, space, space.root, 1),
      ...(screen.overlay._tag === "Switcher"
        ? [switcherView(screen, screen.overlay.order, screen.overlay.at)]
        : []),
    ],
  };
};

const row = (event: string, label: string, selected: boolean, close?: string): DeviceTree => ({
  t: "View",
  p: {
    style: {
      flexDirection: "row",
      alignItems: "center",
      borderRadius: "$radius",
      backgroundColor: selected ? "$accent" : "transparent",
    },
  },
  c: [
    {
      t: "Pressable",
      p: {
        onPress: { event },
        label,
        style: { flex: 1, paddingHorizontal: 12, paddingVertical: 10 },
      },
      c: [text(label, { style: { fontSize: 16 } })],
    },
    ...(close === undefined ? [] : [button(close, `Close ${label}`, "×")]),
  ],
});

const heading = (content: string): DeviceTree =>
  text(content, {
    style: {
      fontSize: 13,
      fontWeight: "600",
      color: "$muted-foreground",
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
  });

const phoneList = (screen: Screen): DeviceTree => {
  const space = currentOf(screen.layout);
  const focused = focusedOf(space);
  return {
    t: "ScrollView",
    p: { style: { flex: 1 } },
    c: [
      heading("Tabs"),
      ...space.recent.map((tab) => {
        const title = titleOf(screen, space.tabs[tab]);
        return row(`focus:${tab}`, title, tab === focused, `close:${tab}`);
      }),
      row("new-tab", "New tab", false),
      heading("Spaces"),
      ...screen.layout.spaces.map((each) =>
        row(`space:${each.id}`, spaceName(screen, each), each.id === space.id),
      ),
      row("new-space", "New Space", false),
    ],
  };
};

const phone = (screen: Screen): DeviceTree => {
  const space = currentOf(screen.layout);
  const focused = focusedOf(space);
  const listing = screen.overlay._tag === "PhoneList";
  return {
    t: "View",
    p: { style: { flex: 1, backgroundColor: "$background" } },
    c: [
      {
        t: "View",
        p: {
          style: {
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingHorizontal: 12,
            paddingVertical: 8,
            backgroundColor: "$muted",
          },
        },
        c: [
          text(
            listing
              ? spaceName(screen, space)
              : titleOf(screen, focused === undefined ? undefined : space.tabs[focused]),
            {
              style: { flex: 1, fontSize: 16, fontWeight: "600" },
            },
          ),
          {
            t: "Pressable",
            p: {
              onPress: { event: listing ? "phone-list-close" : "phone-list" },
              label: listing ? "Close tab list" : `${space.recent.length} tabs`,
              style: {
                minWidth: 28,
                paddingHorizontal: 8,
                paddingVertical: 4,
                alignItems: "center",
                borderRadius: "$radius",
                borderWidth: 1.5,
                borderColor: "$foreground",
              },
            },
            c: [
              text(listing ? "Done" : String(space.recent.length), {
                style: { fontSize: 14, fontWeight: "600" },
              }),
            ],
          },
        ],
      },
      {
        t: "View",
        p: { style: { flex: 1 } },
        c: [
          listing
            ? phoneList(screen)
            : focused === undefined
              ? launcherOf(screen, undefined)
              : contentOf(screen, space, focused),
        ],
      },
    ],
  };
};

export const render = (screen: Screen): DeviceTree => ({
  t: "Keys",
  p: { bindings: bindings(screen.overlay) },
  c: [screen.phone ? phone(screen) : desktop(screen)],
});
