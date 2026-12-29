import type { DockviewApi, DockviewGroupPanel, SerializedDockview } from "dockview";
import type { Limits } from "../../service/layout-store.ts";

type Bounds = Omit<Limits, "widthShare" | "heightShare">;

// dockview's own bounds for a group, which a Panel returns to when its limits go.
const open: Required<Bounds> = {
  minimumWidth: 100,
  maximumWidth: Number.MAX_SAFE_INTEGER,
  minimumHeight: 100,
  maximumHeight: Number.MAX_SAFE_INTEGER,
};

export const boundsOf = (own: Limits): Bounds => ({
  ...(own.minimumWidth === undefined ? {} : { minimumWidth: own.minimumWidth }),
  ...(own.maximumWidth === undefined ? {} : { maximumWidth: own.maximumWidth }),
  ...(own.minimumHeight === undefined ? {} : { minimumHeight: own.minimumHeight }),
  ...(own.maximumHeight === undefined ? {} : { maximumHeight: own.maximumHeight }),
});

export const applyLimits = (api: DockviewApi, limits: Readonly<Record<string, Limits>>) => {
  for (const group of api.groups) {
    const own = limits[group.id];
    if (own !== undefined) group.api.setConstraints(boundsOf(own));
  }
};

type Node = SerializedDockview["grid"]["root"];

// The ids of the groups that share a row or column with each group, null for a nested row or column.
const neighboursOf = (dock: SerializedDockview) => {
  const found = new Map<string, ReadonlyArray<string | null>>();
  const walk = (node: Node) => {
    if (!Array.isArray(node.data)) return;
    const children = node.data;
    const ids = children.map((child) => (Array.isArray(child.data) ? null : child.data.id));
    for (const id of ids)
      if (id !== null)
        found.set(
          id,
          ids.filter((other) => other !== id),
        );
    children.forEach(walk);
  };
  walk(dock.grid.root);
  return found;
};

// Before group goes: its limits go with it, and a Panel left alone in its row or column loses its
// own, which would otherwise leave an empty strip beside it.
export const releaseLimits = (
  api: DockviewApi,
  limits: Record<string, Limits>,
  group: DockviewGroupPanel,
) => {
  const [alone, ...more] = neighboursOf(api.toJSON()).get(group.id) ?? [];
  delete limits[group.id];
  if (alone === null || alone === undefined || more.length > 0) return;
  delete limits[alone];
  api.groups.find(({ id }) => id === alone)?.api.setConstraints(open);
};
