import type { DockviewGroupPanel } from "dockview";
import * as Effect from "effect/Effect";
import { type Plugin, pickerOf, type ReadyPicker, newTabIn } from "@usepico/ui-page/front-end";
import { panelId } from "../open.ts";
import type { Space } from "../space.ts";

// What answers the + of a Panel: the picker the NewTab hook names over the latest list of plugins, if a
// loaded plugin offers it, and else the menu the caller gives. A plugin that leaves gives the next list,
// so the next click shows the menu.
export const makeNewTab = (host: { readonly run: (effect: Effect.Effect<unknown>) => unknown }) => {
  let picker: ReadyPicker | undefined;
  return {
    offer: (plugins: ReadonlyArray<Plugin>) =>
      Effect.map(newTabIn(plugins), (id) => {
        picker = pickerOf(plugins, id);
      }),
    ask: (space: Space, group: DockviewGroupPanel, menu: () => void) => {
      if (picker === undefined) return menu();
      const { left, top, width, height } = group.element.getBoundingClientRect();
      host.run(
        picker.open({ panel: panelId(space.id, group.id), at: { left, top, width, height } }),
      );
    },
  };
};
