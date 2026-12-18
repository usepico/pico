import type { DeviceTree } from "@usepico/ui-api";

type ViewProps = NonNullable<Extract<DeviceTree, { readonly t: "View" }>["p"]>;
export type Gestures = Pick<ViewProps, "drag" | "drop">;

export const slot = (name: string): DeviceTree => ({
  t: "Subscribe",
  p: { action: "pico/ui/slot", input: { slot: name } },
});

export const text = (
  content: string,
  style: Extract<DeviceTree, { readonly t: "Text" }>["p"] = {},
): DeviceTree => ({ t: "Text", p: { numberOfLines: 1, ...style }, c: [content] });

export const button = (event: string, label: string, glyph: string): DeviceTree => ({
  t: "Pressable",
  p: {
    onPress: { event },
    label,
    style: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: "$radius" },
    pressedStyle: { backgroundColor: "$accent" },
  },
  c: [text(glyph, { style: { fontSize: 13, color: "$muted-foreground" } })],
});

export const chip = (
  k: string,
  name: string,
  selected: boolean,
  select: { readonly event: string; readonly label: string },
  close: { readonly event: string; readonly label: string },
  gestures: Gestures = {},
  marks: ReadonlyArray<DeviceTree> = [],
): DeviceTree => ({
  t: "View",
  k,
  p: {
    ...gestures,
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
    ...marks,
  ],
});
