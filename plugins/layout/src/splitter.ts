import type { DeviceTree } from "@usepico/ui-api";
import type { Layout, Space } from "./layout.ts";
import type { Gesture } from "./gesture.ts";
import { type Edge, edgesOf, percent } from "./tree.ts";

type At = Pick<Edge, "path" | "index">;

const edgeArg = (space: Space, edge: At) => `${space.id}:${edge.path.join(".")}:${edge.index}`;

export const edgeOf = (layout: Layout, arg: string) => {
  const space = layout.spaces.find((each) => arg.startsWith(`${each.id}:`));
  const edge =
    space?.root == null
      ? undefined
      : edgesOf(space.root).find((each) => edgeArg(space, each) === arg);
  return space === undefined || edge === undefined ? undefined : { space, edge };
};

const sameEdge = (a: At, b: At) => a.index === b.index && a.path.join(".") === b.path.join(".");

export const splitterView = (gesture: Gesture, space: Space, edge: Edge): DeviceTree => {
  const row = edge.direction === "row";
  const dragging = gesture._tag === "Resizing" && sameEdge(gesture.edge, edge);
  return {
    t: "View",
    k: `edge:${edge.path.join(".")}:${edge.index}`,
    p: {
      resize: { event: `resize:${edgeArg(space, edge)}`, axis: row ? "x" : "y" },
      style: {
        position: "absolute",
        zIndex: 2,
        opacity: dragging ? 0.6 : 0,
        cursor: row ? "col-resize" : "row-resize",
        ...(row
          ? {
              left: percent(edge.after.left),
              top: percent(edge.split.top),
              height: percent(edge.split.height),
              width: 6,
              marginHorizontal: -3,
            }
          : {
              top: percent(edge.after.top),
              left: percent(edge.split.left),
              width: percent(edge.split.width),
              height: 6,
              marginVertical: -3,
            }),
      },
      hoverStyle: { opacity: 0.6 },
    },
    c: [
      {
        t: "View",
        p: {
          style: {
            position: "absolute",
            backgroundColor: "$pico/layout.splitter",
            ...(row
              ? { left: 2, width: 2, top: 0, bottom: 0 }
              : { top: 2, height: 2, left: 0, right: 0 }),
          },
        },
      },
    ],
  };
};
