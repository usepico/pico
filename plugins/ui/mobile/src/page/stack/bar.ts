import { element } from "@usepico/ui-page/element";
import type { Stack } from "./stack.ts";

const icon = (path: string) => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
  line.setAttribute("d", path);
  svg.append(line);
  return svg;
};

const button = (label: string, path: string) => {
  const made = element("button", "pico-bar-button");
  made.setAttribute("aria-label", label);
  made.append(icon(path));
  return made;
};

// The bar over the pages: the menu button and the way to the pairing page on home, a back button on every
// other page, and the title of the page in view,
// with a dot after it while the page has unsaved changes.
export const makeBar = (
  header: HTMLElement,
  actions: {
    readonly back: () => void;
    readonly menu: (button: HTMLElement) => void;
    readonly pair: () => void;
  },
) => {
  const menu = button("Open a page", "M4 7h16M4 12h16M4 17h16");
  menu.setAttribute("aria-haspopup", "menu");
  menu.addEventListener("click", () => actions.menu(menu));
  const back = button("Back", "M15 5l-7 7 7 7");
  back.addEventListener("click", actions.back);
  const heading = element("h1", "pico-bar-title");
  const name = element("span", "pico-bar-name");
  const dot = element("span", "pico-bar-dot");
  dot.setAttribute("role", "img");
  dot.setAttribute("aria-label", "Unsaved changes");
  heading.append(name, dot);
  const pair = element("button", "pico-bar-button pico-bar-text", "Pair");
  pair.addEventListener("click", actions.pair);
  header.prepend(menu, back, heading, pair);
  return {
    show: (stack: Stack, title: string, unsaved: boolean) => {
      const atHome = stack.length === 1;
      menu.hidden = !atHome;
      back.hidden = atHome;
      pair.hidden = !atHome;
      name.textContent = atHome ? "Sessions" : title;
      heading.toggleAttribute("data-unsaved", unsaved);
    },
  };
};
