import type { DockviewGroupPanel, SerializedDockview } from "dockview";
import type { Limits } from "../../service/layout-store.ts";
import type { Space } from "../space.ts";

type Node = SerializedDockview["grid"]["root"];

const lengthOf = (node: Node) => node.size ?? 0;

// Each Panel that asks for a part of its row or column, with the length of that row or column.
const askingIn = (dock: SerializedDockview, limits: Readonly<Record<string, Limits>>) => {
  const found: Array<{
    readonly id: string;
    readonly across: boolean;
    readonly total: number;
  }> = [];
  const walk = (node: Node, across: boolean) => {
    if (!Array.isArray(node.data)) return;
    const children = node.data;
    const total = children.reduce((sum, child) => sum + lengthOf(child), 0);
    for (const child of children) {
      if (Array.isArray(child.data)) walk(child, !across);
      else {
        const own = limits[child.data.id];
        if ((across ? own?.widthShare : own?.heightShare) !== undefined)
          found.push({ id: child.data.id, across, total });
      }
    }
  };
  walk(dock.grid.root, dock.grid.orientation === "HORIZONTAL");
  return found;
};

const clamp = (value: number, min: number | undefined, max: number | undefined) =>
  Math.min(max ?? Infinity, Math.max(min ?? 0, value));

const shareOf = (own: Limits, across: boolean) => (across ? own.widthShare : own.heightShare);

// dockview keeps a Panel's size as a part of its row or column, but only as the limits left it, so a
// share a limit once cut down is lost on the next resize. Each Panel that asks for a share is set to that
// share of its row or column again, within its limits.
const settleShares = (space: Space) => {
  const groups = new Map(space.api.groups.map((group) => [group.id, group]));
  for (const { id, across, total } of askingIn(space.api.toJSON(), space.limits)) {
    const own = space.limits[id];
    const group = groups.get(id);
    const share = own === undefined ? undefined : shareOf(own, across);
    if (own === undefined || group === undefined || share === undefined) continue;
    const size = Math.round(
      across
        ? clamp(share * total, own.minimumWidth, own.maximumWidth)
        : clamp(share * total, own.minimumHeight, own.maximumHeight),
    );
    group.api.setSize(across ? { width: size } : { height: size });
  }
};

// Lays a Space out at the size of its element, which is what it has once it is shown, and sets its shares.
const fitSpace = (space: Space) => {
  space.api.layout(space.element.clientWidth, space.element.clientHeight, true);
  settleShares(space);
};

// Shows the Space with the id current and hides the others, and lays out the one it shows.
export const showOnly = (spaces: ReadonlyArray<Space>, current: string) => {
  for (const space of spaces) {
    const shown = space.id === current;
    if (space.element.hidden !== shown) continue;
    space.element.hidden = !shown;
    space.element.inert = !shown;
    if (shown) fitSpace(space);
  }
};

// Keeps the shares of a Space: they are set again after each change of size, and a sash the user drags
// gives the Panels it moved the share they have when it is let go. changed runs after such a drag.
export const followShares = (space: Space, changed: () => void) => {
  let settling = false;
  let dragging = false;
  let queued = false;
  const settle = () => {
    queued = false;
    if (dragging) return;
    settling = true;
    try {
      settleShares(space);
    } finally {
      settling = false;
    }
  };
  const resized = () => {
    if (settling || dragging || queued) return;
    queued = true;
    queueMicrotask(settle);
  };
  const watched = new WeakSet<DockviewGroupPanel>();
  const watch = (group: DockviewGroupPanel) => {
    if (watched.has(group) || group.api.location.type !== "grid") return;
    watched.add(group);
    group.api.onDidDimensionsChange(resized);
  };
  space.api.onDidAddGroup(watch);
  space.api.groups.forEach(watch);

  const taken = () =>
    askingIn(space.api.toJSON(), space.limits).flatMap(({ id, across, total }) => {
      const group = space.api.groups.find((each) => each.id === id);
      return group === undefined
        ? []
        : [
            {
              id,
              across,
              total,
              size: across ? group.api.width : group.api.height,
            },
          ];
    });
  let before: ReturnType<typeof taken> = [];
  const released = () => {
    document.removeEventListener("pointerup", released);
    document.removeEventListener("pointercancel", released);
    if (!dragging) return;
    dragging = false;
    const after = new Map(taken().map((each) => [each.id, each] as const));
    let moved = false;
    for (const was of before) {
      const now = after.get(was.id);
      const own = space.limits[was.id];
      if (now === undefined || own === undefined || Math.abs(now.size - was.size) < 1) continue;
      const share = now.size / now.total;
      space.limits[was.id] = {
        ...own,
        ...(was.across ? { widthShare: share } : { heightShare: share }),
      };
      moved = true;
    }
    if (moved) changed();
  };
  space.element.addEventListener(
    "pointerdown",
    (event) => {
      if (!(event.target instanceof Element) || event.target.closest(".dv-sash") === null) return;
      before = taken();
      dragging = true;
      document.addEventListener("pointerup", released);
      document.addEventListener("pointercancel", released);
    },
    true,
  );
};
