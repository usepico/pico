import type { ShownTabs } from "@usepico/ui/client";
import { shownIn } from "./open.ts";
import { panelsOf, type Space } from "./space.ts";

export const tabsOf = (
  spaces: ReadonlyArray<Space>,
  current: string,
  sidebar: ShownTabs["sidebar"],
): ShownTabs => {
  const tabs = (each: ReadonlyArray<Space>) =>
    each.flatMap((space) => shownIn(panelsOf(space) ?? []));
  const here = spaces.find(({ id }) => id === current);
  const [first] = (here && panelsOf(here)) ?? [];
  return {
    panel: shownIn(first === undefined ? [] : [first]),
    near: tabs(spaces.filter(({ id }) => id === current)),
    others: tabs(spaces.filter(({ id }) => id !== current)),
    sidebar,
  };
};
