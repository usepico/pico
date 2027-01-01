import type { IWatermarkRenderer } from "dockview";
import type { UiPlugin } from "@usepico/ui/client";
import { element } from "@usepico/ui-page/element";
import type { ReadyPreset } from "@usepico/ui-page/front-end";
import { icon } from "@usepico/ui-page/icons";
import {
  type GroupId,
  groupIdOf,
  noGroup,
  openTabCommand,
  panelsOf,
  reopenCommand,
  type Space,
} from "../space.ts";
import { areaOf, type Layout, layoutOf, outlineOf, pictureOf } from "./picture.ts";

export interface EmptyPanelHost {
  readonly docks: HTMLElement;
  readonly presets: () => ReadonlyArray<ReadyPreset>;
  readonly openers: () => ReadonlyArray<UiPlugin.Opener>;
  // True while the first open waits for a preset.
  readonly pending: () => boolean;
  readonly sidebarTitle: (space: Space) => string | undefined;
  readonly reopenLabel: () => string | undefined;
  readonly choose: (space: Space, preset: ReadyPreset, picture: HTMLElement) => void;
  readonly rename: (space: Space, name: string) => void;
  readonly start: (space: Space, group: GroupId, open: UiPlugin.Opener["open"]) => void;
  readonly openMenu: (space: Space, group: GroupId) => void;
  readonly reopen: () => void;
  // The user typed in the name field.
  readonly touched: () => void;
}

const button = (label: string, name: "square-pen" | "plus" | "rotate-ccw") => {
  const made = element("button", "pico-empty-action");
  made.append(icon(name), element("span", "", label));
  return made;
};

// What an empty Panel shows. In a blank Space it is the page that starts it: its name to edit, a picture
// and label for each layout, and the buttons. Elsewhere it is one line and the buttons.
export const makeEmptyPanels = (host: EmptyPanelHost) => {
  const live = new Set<() => void>();
  let outlined: HTMLElement | undefined;
  const hideOutline = () => {
    outlined?.remove();
    outlined = undefined;
  };
  const watermark = (spaceOf: () => Space | undefined): IWatermarkRenderer => {
    const root = element("div", "pico-empty");
    root.dataset["testid"] = "ui-desktop/empty-panel";
    let group = noGroup;
    let inPanel = true;
    let key = "";
    let title: HTMLInputElement | undefined;
    let sized = "";
    let cards: Array<{ readonly card: HTMLElement; readonly layout: Layout }> = [];

    const actions = (
      space: Space,
      openers: ReadonlyArray<UiPlugin.Opener>,
      reopen: string | undefined,
    ) => {
      const row = element("div", "pico-empty-actions");
      for (const { label } of openers) {
        const start = button(label, "square-pen");
        start.dataset["key"] = `open ${label}`;
        start.addEventListener("click", () => {
          const now = host.openers().find((each) => each.label === label);
          if (now !== undefined) host.start(space, group, now.open);
        });
        row.append(start);
      }
      const more = button("Open…", "plus");
      more.dataset["key"] = "open menu";
      more.dataset["command"] = openTabCommand;
      more.addEventListener("click", () => host.openMenu(space, group));
      row.append(more);
      if (reopen !== undefined) {
        const again = button(reopen, "rotate-ccw");
        again.dataset["key"] = "reopen";
        again.dataset["command"] = reopenCommand;
        again.addEventListener("click", host.reopen);
        row.append(again);
      }
      return row;
    };

    const nameField = (space: Space) => {
      const field = element("input", "pico-empty-title");
      field.value = space.title;
      field.maxLength = 40;
      field.spellcheck = false;
      field.setAttribute("aria-label", "Space name");
      field.dataset["key"] = "title";
      const commit = () => {
        host.rename(space, field.value);
        field.value = space.title;
      };
      field.addEventListener("keydown", (event) => {
        if (event.isComposing) return;
        if (event.key === "Enter") {
          event.preventDefault();
          field.blur();
        } else if (event.key === "Escape") {
          field.value = space.title;
          field.blur();
        }
      });
      field.addEventListener("input", host.touched);
      field.addEventListener("blur", commit);
      title = field;
      return field;
    };

    const presetButton = (space: Space, preset: ReadyPreset) => {
      const layout = layoutOf(preset);
      const picture = pictureOf(layout, areaOf(host.docks));
      const card = element("button", "pico-preset");
      cards.push({ card, layout });
      card.dataset["key"] = `preset ${preset.id}`;
      const text = element("span", "pico-preset-text");
      text.append(element("span", "pico-preset-label", preset.label));
      if (preset.note !== undefined) text.append(element("span", "pico-preset-note", preset.note));
      card.append(picture, text);
      const latest = () => host.presets().find((each) => each.id === preset.id) ?? preset;
      const show = () => {
        hideOutline();
        outlined = outlineOf(layoutOf(latest()), areaOf(host.docks));
        host.docks.append(outlined);
      };
      card.addEventListener("pointerenter", show);
      card.addEventListener("focus", show);
      card.addEventListener("pointerleave", hideOutline);
      card.addEventListener("blur", hideOutline);
      card.addEventListener("click", () => {
        hideOutline();
        host.choose(space, latest(), card.querySelector<HTMLElement>(".pico-picture") ?? picture);
      });
      return card;
    };

    const render = () => {
      const space = spaceOf();
      if (space === undefined || !inPanel) return;
      const panels = panelsOf(space) ?? [];
      const blank = space.blank && panels.length === 1;
      const bare = panels.every(({ tabs }) => tabs.length === 0);
      const presets = blank ? host.presets() : [];
      const openers = host.openers();
      const reopen = host.reopenLabel();
      const sidebar = blank || !bare ? undefined : host.sidebarTitle(space);
      root.toggleAttribute("data-pending", blank && host.pending());
      const next = JSON.stringify([
        blank,
        presets.map(({ id, label, note, sidebar, panels }) => [
          id,
          label,
          note,
          sidebar !== null,
          panels,
        ]),
        openers.map(({ label }) => label),
        reopen,
        sidebar,
      ]);
      const area = areaOf(host.docks);
      const now = `${area.width}x${area.height}`;
      if (next === key) {
        if (title !== undefined && document.activeElement !== title) title.value = space.title;
        if (now !== sized) {
          sized = now;
          hideOutline();
          for (const { card, layout } of cards)
            card.querySelector(".pico-picture")?.replaceWith(pictureOf(layout, area));
        }
        return;
      }
      key = next;
      sized = now;
      cards = [];
      const typed =
        title !== undefined && document.activeElement === title
          ? {
              text: title.value,
              from: title.selectionStart,
              to: title.selectionEnd,
            }
          : undefined;
      const active = document.activeElement;
      const focused =
        active instanceof HTMLElement && root.contains(active) ? active.dataset["key"] : undefined;
      title = undefined;
      hideOutline();
      if (blank) {
        const page = element("div", "pico-blank");
        page.append(
          nameField(space),
          element(
            "p",
            "pico-blank-lead",
            presets.length > 0
              ? "Start from a layout, or open one thing at a time."
              : "Open one thing at a time.",
          ),
        );
        if (presets.length > 0) {
          const list = element("div", "pico-presets");
          list.setAttribute("role", "group");
          list.setAttribute("aria-label", "Layouts");
          list.append(...presets.map((preset) => presetButton(space, preset)));
          page.append(list);
        }
        page.append(actions(space, openers, reopen));
        root.replaceChildren(page);
      } else {
        const page = element("div", "pico-empty-short");
        page.append(
          element(
            "p",
            "pico-empty-line",
            sidebar === undefined
              ? "Nothing open in this Panel"
              : `Open something from ${sidebar} on the left`,
          ),
          actions(space, openers, reopen),
        );
        root.replaceChildren(page);
      }
      if (focused !== undefined)
        root.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"]`)?.focus();
      const field = root.querySelector<HTMLInputElement>('[data-key="title"]');
      if (typed !== undefined && field !== null) {
        field.value = typed.text;
        field.setSelectionRange(typed.from, typed.to);
      }
    };

    return {
      element: root,
      init: (params) => {
        group = params.group === undefined ? noGroup : groupIdOf(params.group);
        inPanel = params.group?.api.location.type !== "edge";
        live.add(render);
        render();
      },
      dispose: () => {
        live.delete(render);
        hideOutline();
      },
    };
  };

  const refresh = () => live.forEach((render) => render());
  new ResizeObserver(refresh).observe(host.docks);
  return { watermark, refresh, hideOutline };
};
