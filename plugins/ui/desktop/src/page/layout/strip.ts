import { getPanelData } from "dockview";
import { element } from "@usepico/ui-page/element";
import { icon } from "./icons.ts";

export interface StripActions {
  readonly switchTo: (space: string) => void;
  readonly close: (space: string) => void;
  readonly add: () => void;
  // Moves a tab dragged out of a Panel to the Space, or to a new Space of its own.
  readonly drop: (tab: string, to: { readonly space: string } | "new") => void;
}

export const firstFree = (titles: ReadonlyArray<string>) => {
  let n = 1;
  while (titles.includes(`Space ${n}`)) n += 1;
  return `Space ${n}`;
};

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
// scroll sideways with a mouse wheel too, as browsers' tab strips do, and keep the current Space in view when
// they get narrower. A tab dropped on a chip moves
// to that Space, and one dropped on the add button to a Space of its own. Focus stays on the control
// it was on, or moves to the current Space when its own Space is gone.
export const showStrip = (
  strip: HTMLElement,
  spaces: ReadonlyArray<{ readonly id: string; readonly title: string }>,
  current: string,
  actions: StripActions,
) => {
  const focused = document.activeElement;
  const refocus =
    focused instanceof HTMLElement && strip.contains(focused) ? focused.dataset["key"] : undefined;
  const add = element("button", "pico-space-add");
  add.append(icon("plus"));
  add.dataset["key"] = "add";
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
      title.dataset["key"] = `title ${space.id}`;
      title.setAttribute("aria-pressed", String(space.id === current));
      title.addEventListener("click", () => actions.switchTo(space.id));
      chip.append(title);
      if (spaces.length > 1) {
        const close = element("button", "pico-space-close");
        close.append(icon("x"));
        close.dataset["key"] = `close ${space.id}`;
        close.setAttribute("aria-label", `Close ${space.title}`);
        close.addEventListener("click", () => actions.close(space.id));
        chip.append(close);
      }
      acceptTabs(chip, (tab) => actions.drop(tab, { space: space.id }));
      return chip;
    }),
  );
  strip.replaceChildren(chips, add);
  const pressed = chips.querySelector<HTMLElement>('[aria-pressed="true"]');
  const keepInView = () => pressed?.scrollIntoView({ block: "nearest", inline: "nearest" });
  keepInView();
  new ResizeObserver(keepInView).observe(chips);
  if (refocus !== undefined)
    (strip.querySelector<HTMLElement>(`[data-key="${refocus}"]`) ?? pressed)?.focus();
};
