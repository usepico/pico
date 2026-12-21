import * as Feature from "effect/ui/Feature";
import { acceptsNoProps } from "../roots.ts";
import type { Plugin } from "../service/plugins.ts";
import { element } from "./element.ts";

// The + menu of a Panel: each Feature a plugin lists in its tabs that opens without props, in plugin
// list order, and why a plugin whose ui module did not load offers none.
export const makeMenu = (parent: HTMLElement) => {
  const menu = element("div", "pico-menu");
  menu.setAttribute("role", "menu");
  menu.popover = "auto";
  parent.append(menu);
  return {
    show: (
      anchor: HTMLElement,
      plugins: ReadonlyArray<Plugin>,
      choose: (feature: string) => void,
    ) => {
      const items = plugins.flatMap((plugin): ReadonlyArray<HTMLElement> =>
        plugin._tag === "Broken"
          ? [element("p", "pico-menu-problem", plugin.problem)]
          : plugin.tabs.filter(acceptsNoProps).map((feature) => {
              const name = feature[Feature.TypeId].name;
              const item = element("button", "pico-menu-item", name);
              item.setAttribute("role", "menuitem");
              item.addEventListener("click", () => {
                menu.hidePopover();
                choose(name);
              });
              return item;
            }),
      );
      menu.replaceChildren(
        ...(items.length > 0 ? items : [element("p", "pico-menu-problem", "Nothing to open")]),
      );
      const { left, bottom } = anchor.getBoundingClientRect();
      menu.style.left = `${left}px`;
      menu.style.top = `${bottom + 2}px`;
      menu.showPopover();
      menu.querySelector("button")?.focus();
    },
  };
};
