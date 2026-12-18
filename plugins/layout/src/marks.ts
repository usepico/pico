import type { DeviceTree, ViewStyle } from "@usepico/ui-api";
import { text } from "./controls.ts";
import type { Side } from "./edit.ts";

export type Zone = Side | "center";

const drop = "$pico/layout.drop";

const fill = (style: ViewStyle = {}): ViewStyle => ({
  position: "absolute",
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  ...style,
});

export const tint: DeviceTree = {
  t: "View",
  p: { style: fill({ backgroundColor: drop, opacity: 0.14 }) },
};

const line = (side: "left" | "right"): DeviceTree => ({
  t: "View",
  k: "insert",
  p: {
    style: {
      position: "absolute",
      top: 2,
      bottom: 2,
      [side]: -3,
      width: 2,
      borderRadius: 1,
      backgroundColor: drop,
    },
  },
});

export const linesAt = (index: number | undefined, count: number) => (at: number) =>
  index === at ? [line("left")] : index === count && at === count - 1 ? [line("right")] : [];

export const hot: DeviceTree = {
  t: "View",
  k: "hot",
  p: { style: fill({ borderRadius: "$radius", borderWidth: 2, borderColor: drop }) },
};

const regions: Record<Zone, ViewStyle> = {
  center: fill(),
  left: fill({ right: "50%" }),
  right: fill({ left: "50%" }),
  top: fill({ bottom: "50%" }),
  bottom: fill({ top: "50%" }),
};

const inset = { top: 4, left: 4, right: 4, bottom: 4, borderRadius: 8 } as const;

export const indicator = (zone: Zone): DeviceTree => ({
  t: "View",
  k: `drop:${zone}`,
  p: { style: { ...regions[zone], zIndex: 3 } },
  c: [
    { t: "View", p: { style: fill({ ...inset, backgroundColor: drop, opacity: 0.22 }) } },
    { t: "View", p: { style: fill({ ...inset, borderWidth: 2, borderColor: drop }) } },
  ],
});

export const ghost = (title: string): DeviceTree => ({
  t: "View",
  p: {
    style: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 6,
      backgroundColor: "$primary",
    },
  },
  c: [text(title, { style: { fontSize: 12, color: "$primary-foreground" } })],
});
