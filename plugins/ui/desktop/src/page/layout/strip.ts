import { getPanelData } from "dockview";
import { element } from "@usepico/ui-page/element";
import { icon } from "@usepico/ui-page/icons";

export interface StripActions {
  readonly switchTo: (space: string) => void;
  readonly close: (space: string) => void;
  readonly add: () => void;
  // Opens the menu of layouts a new Space can start from, below the button.
  readonly more: (anchor: HTMLElement) => void;
  readonly rename: (space: string) => void;
  // Moves a tab dragged out of a Panel to the Space, or to a new Space of its own.
  readonly drop: (tab: string, to: { readonly space: string } | "new") => void;
}

export interface Renaming {
  readonly space: string;
  readonly field: HTMLInputElement;
}

// The field a Space's name is typed in. Enter and leaving it give the name to done, Escape gives
// null, and back is true for the keys, which leave the focus to done. The same field stays while the
// strip is built again around it, so what was typed stays.
export const makeRenameField = (
  name: string,
  done: (name: string | null, back: boolean) => void,
) => {
  const field = element("input", "pico-space-rename");
  field.value = name;
  field.maxLength = 40;
  field.setAttribute("aria-label", "Space name");
  field.dataset["key"] = "rename";
  const fit = () => {
    field.style.width = `${Math.max(6, field.value.length + 1)}ch`;
  };
  fit();
  field.addEventListener("input", fit);
  field.addEventListener("keydown", (event) => {
    if (event.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
    event.preventDefault();
    done(event.key === "Enter" ? field.value : null, true);
  });
  // A rebuilt strip moves the field and focuses it again within the same task.
  field.addEventListener("blur", () => {
    queueMicrotask(() => {
      if (document.activeElement !== field) done(field.value, false);
    });
  });
  return field;
};

const titleButton = (
  space: { readonly id: string; readonly title: string },
  pressed: boolean,
  actions: StripActions,
) => {
  const title = element("button", "pico-space-title", space.title);
  title.dataset["key"] = `title ${space.id}`;
  title.dataset["testid"] = "ui-desktop/space-title";
  title.setAttribute("aria-pressed", String(pressed));
  title.addEventListener("click", () => actions.switchTo(space.id));
  title.addEventListener("dblclick", () => actions.rename(space.id));
  return title;
};

// Ends the rename of a Space in place, so a control that is pressed while the field blurs stays in
// the document and gets its click.
export const settleChip = (
  strip: HTMLElement,
  space: { readonly id: string; readonly title: string },
  pressed: boolean,
  actions: StripActions,
) => {
  const chip = strip.querySelector<HTMLElement>(`.pico-space[data-space="${space.id}"]`);
  chip?.querySelector(".pico-space-rename")?.replaceWith(titleButton(space, pressed, actions));
  chip?.querySelector(".pico-space-close")?.setAttribute("aria-label", `Close ${space.title}`);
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
// a close button on each while there is more than one, a button that adds a Space and one beside it that
// opens the menu of layouts to start one from. The chips
// scroll sideways with a mouse wheel too, as browsers' tab strips do, and keep the current Space in
// view when they get narrower. A tab dropped on a chip moves to that Space, and one dropped on the
// add button to a Space of its own. Focus stays on the control it was on, or moves to the current
// Space when its own Space is gone.
export const showStrip = (
  strip: HTMLElement,
  spaces: ReadonlyArray<{ readonly id: string; readonly title: string }>,
  current: string,
  actions: StripActions,
  renaming: Renaming | undefined,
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
  const more = element("button", "pico-space-more");
  more.append(icon("chevron-down"));
  more.dataset["key"] = "more";
  more.setAttribute("aria-label", "New Space from a layout");
  more.setAttribute("aria-haspopup", "menu");
  more.addEventListener("click", () => actions.more(more));
  const chips = element("div", "pico-space-chips");
  chips.dataset["testid"] = "ui-desktop/space-strip";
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
      chip.dataset["space"] = space.id;
      if (renaming?.space === space.id) chip.append(renaming.field);
      else {
        chip.append(titleButton(space, space.id === current, actions));
      }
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
  strip.replaceChildren(chips, add, more);
  const pressed = chips.querySelector<HTMLElement>('[aria-pressed="true"], .pico-space-rename');
  const keepInView = () => pressed?.scrollIntoView({ block: "nearest", inline: "nearest" });
  keepInView();
  new ResizeObserver(keepInView).observe(chips);
  if (refocus !== undefined)
    (strip.querySelector<HTMLElement>(`[data-key="${refocus}"]`) ?? pressed)?.focus();
};
