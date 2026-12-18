import type { Call, DeviceTree } from "@usepico/ui-api";
import { slot, text } from "./controls.ts";
import { keyOf, type Space } from "./layout.ts";
import { type Screen, viewOf } from "./screen.ts";
import type { TabId } from "./tree.ts";

const notAvailable = (call: Call): DeviceTree => ({
  t: "View",
  p: { style: { flex: 1, alignItems: "center", justifyContent: "center", gap: 4, padding: 16 } },
  c: [
    text("View not available", { style: { fontSize: 14, fontWeight: "500" } }),
    text(`No plugin offers ${call.action}.`, { style: { color: "$muted-foreground" } }),
  ],
});

export const launcherOf = (screen: Screen, tab: TabId | undefined): DeviceTree => ({
  t: "ScrollView",
  p: { style: { flex: 1 } },
  c: [
    {
      t: "View",
      p: { style: { padding: 16, gap: 8 } },
      c: [
        text("Open a view", { style: { fontSize: 15, fontWeight: "600" } }),
        ...screen.catalog.views.flatMap((view): ReadonlyArray<DeviceTree> =>
          view.kind === "tool"
            ? []
            : [
                {
                  t: "Pressable",
                  p: {
                    onPress: { event: `launch:${tab ?? ""}:${keyOf(view.call)}` },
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

export const contentOf = (screen: Screen, space: Space, tab: TabId): DeviceTree => {
  const shown = space.tabs[tab];
  if (shown === undefined || shown._tag === "Launcher") return launcherOf(screen, tab);
  if (viewOf(screen.catalog, shown.call) === undefined) return notAvailable(shown.call);
  return { t: "View", p: { style: { flex: 1 } }, c: [{ t: "Subscribe", p: shown.call }] };
};
