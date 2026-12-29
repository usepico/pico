// One Panel's shown tab and all its tabs, as ids.
interface PanelTabs {
  readonly shown: string | undefined;
  readonly tabs: ReadonlyArray<string>;
}

// A Space's Panels, most recently focused first.
export interface SpaceTabs {
  readonly id: string;
  readonly panels: ReadonlyArray<PanelTabs>;
}

const unique = (ids: ReadonlyArray<string>) => [...new Set(ids)];

// The tab in use: the shown tab of the Panel in use in the current Space.
export const usedTab = (spaces: ReadonlyArray<SpaceTabs>, current: string) =>
  spaces.find(({ id }) => id === current)?.panels[0]?.shown;

// The order a saved layout gives: the shown tab of each Panel, those of the current Space first.
export const seeded = (spaces: ReadonlyArray<SpaceTabs>, current: string) =>
  unique(
    [...spaces.filter(({ id }) => id === current), ...spaces.filter(({ id }) => id !== current)]
      .flatMap(({ panels }) => panels.map(({ shown }) => shown))
      .filter((id) => id !== undefined),
  );

export const touched = (order: ReadonlyArray<string>, id: string) => [
  id,
  ...order.filter((each) => each !== id),
];

export const liveIds = (spaces: ReadonlyArray<SpaceTabs>) =>
  spaces.flatMap(({ panels }) => panels.flatMap(({ tabs }) => tabs));

// Every tab of the window, the one in use first, then by most recent use, and last those never used.
export const ranked = (
  order: ReadonlyArray<string>,
  spaces: ReadonlyArray<SpaceTabs>,
  current: string,
) => {
  const all = liveIds(spaces);
  const live = new Set(all);
  const used = usedTab(spaces, current);
  return unique([
    ...(used === undefined ? [] : [used]),
    ...order.filter((id) => live.has(id)),
    ...all,
  ]);
};
