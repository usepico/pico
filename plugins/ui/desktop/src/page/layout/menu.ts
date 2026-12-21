import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import type { Plugin } from "../service/plugins.ts";
import { element } from "./element.ts";

// The + menu of a Panel: each Feature a plugin lists in its tabs whose props decode from none, with
// the props they decode to, in plugin list order, and why a plugin whose ui module did not load offers
// none. An open menu follows the plugins as they change.
export const makeMenu = (parent: HTMLElement) => {
  const menu = element("div", "pico-menu");
  menu.setAttribute("role", "menu");
  menu.popover = "auto";
  parent.append(menu);
  let plugins: ReadonlyArray<Plugin> = [];
  let choose: (feature: string, props: unknown) => void = () => {};
  const render = () => {
    const items = plugins.flatMap((plugin): ReadonlyArray<HTMLElement> =>
      plugin._tag === "Broken"
        ? [element("p", "pico-menu-problem", plugin.problem)]
        : plugin.tabs.flatMap((feature) =>
            Option.match(Schema.decodeUnknownOption(feature.props)({}), {
              onNone: () => [],
              onSome: (props) => {
                const name = feature[Feature.TypeId].name;
                const item = element("button", "pico-menu-item", name);
                item.setAttribute("role", "menuitem");
                item.addEventListener("click", () => {
                  menu.hidePopover();
                  choose(name, props);
                });
                return [item];
              },
            }),
          ),
    );
    menu.replaceChildren(
      ...(items.length > 0 ? items : [element("p", "pico-menu-problem", "Nothing to open")]),
    );
  };
  return {
    update: (list: ReadonlyArray<Plugin>) => {
      plugins = list;
      render();
    },
    show: (anchor: HTMLElement, chosen: (feature: string, props: unknown) => void) => {
      choose = chosen;
      render();
      const { left, bottom } = anchor.getBoundingClientRect();
      menu.style.left = `${left}px`;
      menu.style.top = `${bottom + 2}px`;
      menu.showPopover();
      menu.querySelector("button")?.focus();
    },
  };
};
