import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import { element } from "./element.ts";
import { chooseFeatures } from "./service/chosen.ts";
import type { Plugin } from "./service/plugins.ts";

// The menu a shell opens Features from: what the window says about the Features it chose, then each Feature a plugin
// lists in its tabs whose props decode from none, with those props encoded again as Layout.open
// encodes them, in plugin list order, and why a plugin whose ui module did not load offers none. An
// open menu follows the plugins as they change, keeping focus on the entry it was on, and stays
// inside the window: below its button, above it when there is no room below, or scrolled.
export const makeMenu = (parent: HTMLElement) => {
  const menu = element("div", "pico-menu");
  menu.setAttribute("role", "menu");
  menu.popover = "auto";
  parent.append(menu);
  let plugins: ReadonlyArray<Plugin> = [];
  let choose: (feature: string, props: unknown) => void = () => {};
  let anchor: HTMLElement | undefined;
  const margin = 4;
  const place = () => {
    if (anchor === undefined || !menu.matches(":popover-open")) return;
    menu.style.left = "0px";
    menu.style.top = "0px";
    const at = anchor.getBoundingClientRect();
    const { width, height } = menu.getBoundingClientRect();
    const below = at.bottom + 2;
    const above = at.top - 2 - height;
    menu.style.left = `${Math.max(margin, Math.min(at.left, innerWidth - width - margin))}px`;
    menu.style.top = `${
      below + height <= innerHeight - margin
        ? below
        : above >= margin
          ? above
          : Math.max(margin, innerHeight - height - margin)
    }px`;
  };
  const render = () => {
    const focused = menu.contains(document.activeElement) ? document.activeElement : null;
    const notices = chooseFeatures(plugins).notices.map((notice) =>
      element("p", "pico-menu-notice", notice),
    );
    const items = plugins.flatMap((plugin): ReadonlyArray<HTMLElement> =>
      plugin._tag === "Broken"
        ? [element("p", "pico-menu-problem", plugin.problem)]
        : plugin.tabs.flatMap((feature) =>
            Option.match(
              Option.flatMap(
                Schema.decodeOption(feature.props)({}),
                Schema.encodeUnknownOption(feature.props),
              ),
              {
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
              },
            ),
          ),
    );
    menu.replaceChildren(
      ...notices,
      ...(items.length > 0 ? items : [element("p", "pico-menu-empty", "Nothing to open")]),
    );
    place();
    if (focused !== null)
      (
        items.find((item) => item.textContent === focused.textContent) ??
        menu.querySelector("button")
      )?.focus();
  };
  return {
    update: (list: ReadonlyArray<Plugin>) => {
      plugins = list;
      render();
    },
    show: (button: HTMLElement, chosen: (feature: string, props: unknown) => void) => {
      choose = chosen;
      anchor = button;
      menu.showPopover();
      render();
      menu.querySelector("button")?.focus();
    },
  };
};
