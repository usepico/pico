import type { DeviceTree } from "@usepico/ui-api";
import { contentOf, launcherOf } from "./content.ts";
import { button, text } from "./controls.ts";
import { currentOf, focusedOf } from "./layout.ts";
import { type Screen, spaceName, titleOf } from "./screen.ts";

const row = (
  event: string,
  label: string,
  selected: boolean,
  close?: { readonly event: string; readonly label: string },
): DeviceTree => ({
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
    ...(close === undefined ? [] : [button(close.event, close.label, "×")]),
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
        return row(`focus:${tab}`, title, tab === focused, {
          event: `close:${tab}`,
          label: `Close ${title}`,
        });
      }),
      row("new-tab", "New tab", false),
      heading("Spaces"),
      ...screen.layout.spaces.map((each) => {
        const name = spaceName(screen, each);
        return row(`space:${each.id}`, name, each.id === space.id, {
          event: `close-space:${each.id}`,
          label: `Close Space ${name}`,
        });
      }),
      row("new-space", "New Space", false),
    ],
  };
};

export const phone = (screen: Screen): DeviceTree => {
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
              label: listing
                ? "Close tab list"
                : `${space.recent.length} ${space.recent.length === 1 ? "tab" : "tabs"}`,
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
