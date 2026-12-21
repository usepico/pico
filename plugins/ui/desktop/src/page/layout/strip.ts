import { getPanelData } from "dockview";
import { element } from "./element.ts";

export interface StripActions {
  readonly switchTo: (space: string) => void;
  readonly close: (space: string) => void;
  readonly add: () => void;
  // Moves a tab dragged out of a Panel to the Space, or to a new Space of its own.
  readonly drop: (tab: string, to: { readonly space: string } | "new") => void;
}

const acceptTabs = (target: HTMLElement, drop: (tab: string) => void) => {
  const dragged = () => getPanelData()?.panelId ?? null;
  target.addEventListener("dragover", (event) => {
    if (dragged() === null) return;
    event.preventDefault();
    target.classList.add("pico-drop");
  });
  target.addEventListener("dragleave", () => target.classList.remove("pico-drop"));
  target.addEventListener("drop", (event) => {
    const tab = dragged();
    target.classList.remove("pico-drop");
    if (tab === null) return;
    event.preventDefault();
    drop(tab);
  });
};

// The strip above the Spaces: a chip for each Space, the current one pressed and scrolled into view,
// a close button on each while there is more than one, and a button that adds a Space. The chips
// scroll sideways with a mouse wheel too, as browsers' tab strips do. A tab dropped on a chip moves
// to that Space, and one dropped on the add button to a Space of its own.
export const showStrip = (
  strip: HTMLElement,
  spaces: ReadonlyArray<{ readonly id: string; readonly title: string }>,
  current: string,
  actions: StripActions,
) => {
  const add = element("button", "pico-space-add", "+");
  add.setAttribute("aria-label", "New Space");
  add.addEventListener("click", actions.add);
  acceptTabs(add, (tab) => actions.drop(tab, "new"));
  const chips = element("div", "pico-space-chips");
  chips.addEventListener(
    "wheel",
    (event) => {
      chips.scrollLeft += event.deltaY;
    },
    { passive: true },
  );
  chips.replaceChildren(
    ...spaces.map((space) => {
      const chip = element("div", "pico-space");
      const title = element("button", "pico-space-title", space.title);
      title.setAttribute("aria-pressed", String(space.id === current));
      title.addEventListener("click", () => actions.switchTo(space.id));
      chip.append(title);
      if (spaces.length > 1) {
        const close = element("button", "pico-space-close", "×");
        close.setAttribute("aria-label", `Close ${space.title}`);
        close.addEventListener("click", () => actions.close(space.id));
        chip.append(close);
      }
      acceptTabs(chip, (tab) => actions.drop(tab, { space: space.id }));
      return chip;
    }),
  );
  strip.replaceChildren(chips, add);
  chips
    .querySelector('[aria-pressed="true"]')
    ?.scrollIntoView({ block: "nearest", inline: "nearest" });
};
