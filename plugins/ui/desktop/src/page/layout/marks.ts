import type { UiPlugin } from "@usepico/ui/client";
import type { Space } from "./space.ts";

// Dockview keeps a tab's accessible name on the tab's wrapper and writes it from the title again on each
// title change and on a new wrapper when the tab moves to another Panel, so paint is what makes the name
// say "unsaved changes" and runs after each of those.
export const makeMarks = (spaces: () => ReadonlyArray<Space>) => {
  const unsaved = new Set<string>();

  const paint = (id: string) => {
    for (const space of spaces()) {
      for (const shown of space.element.querySelectorAll(
        `.dv-default-tab[data-tab-id="${CSS.escape(id)}"]`,
      ))
        shown.toggleAttribute("data-unsaved", unsaved.has(id));
      const wrapper = space.element.querySelector(`.dv-tab[data-tab-panel-id="${CSS.escape(id)}"]`);
      if (wrapper === null) continue;
      const label = space.api.getPanel(id)?.title ?? id;
      wrapper.setAttribute("aria-label", unsaved.has(id) ? `${label}, unsaved changes` : label);
    }
  };

  return {
    set: (id: string, mark: UiPlugin.Unsaved | null) => {
      if (mark === null) unsaved.delete(id);
      else unsaved.add(id);
      paint(id);
    },
    has: (id: string) => unsaved.has(id),
    paintAll: () => unsaved.forEach(paint),
  };
};
