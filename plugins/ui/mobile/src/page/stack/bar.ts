import type { IconName } from "@usepico/ui/client";
import { element } from "@usepico/ui-page/element";
import { icon } from "@usepico/ui-page/icons";
import type { Stack } from "./stack.ts";

const button = (label: string, name: IconName) => {
  const made = element("button", "pico-bar-button");
  made.setAttribute("aria-label", label);
  made.append(icon(name));
  return made;
};

// The bar over the pages: the menu button and the way to the app's hosts on home, a back button on every
// other page, and the title of the page in view, with a dot after it while the page has unsaved changes.
export const makeBar = (
  header: HTMLElement,
  actions: {
    readonly back: () => void;
    readonly menu: (button: HTMLElement) => void;
    readonly hosts: () => void;
  },
) => {
  const menu = button("Open a page", "menu");
  menu.setAttribute("aria-haspopup", "menu");
  menu.addEventListener("click", () => actions.menu(menu));
  const back = button("Back", "chevron-left");
  back.addEventListener("click", actions.back);
  const heading = element("h1", "pico-bar-title");
  const name = element("span", "pico-bar-name");
  const dot = element("span", "pico-bar-dot");
  dot.setAttribute("role", "img");
  dot.setAttribute("aria-label", "Unsaved changes");
  heading.append(name, dot);
  const hosts = element("button", "pico-bar-button pico-bar-text", "Hosts");
  hosts.addEventListener("click", actions.hosts);
  header.prepend(menu, back, heading, hosts);
  return {
    show: (stack: Stack, title: string, unsaved: boolean) => {
      const atHome = stack.length === 1;
      menu.hidden = !atHome;
      back.hidden = atHome;
      hosts.hidden = !atHome;
      name.textContent = atHome ? "Sessions" : title;
      heading.toggleAttribute("data-unsaved", unsaved);
    },
  };
};
